/**
 * Outils du chat : mots-clés suivis et concurrents d'un site (lot 4).
 *
 * Chaque écriture passe par le SERVICE métier qu'appelle la route de l'écran (`src/lib/seo/site-keywords.ts`,
 * `src/lib/seo/sites.ts`), jamais par une écriture Prisma directe. Les services sont importés À LA DEMANDE (import dynamique) :
 * ce module reste sans accès à la base ni lecture d'environnement à l'import, comme l'exige le contrat des outils.
 *
 * Coût : ajouter ou remettre en suivi un mot-clé ne dépense rien sur le moment, mais déclenche un relevé de positions PAYANT
 * (DataForSEO) au prochain passage du worker, et pèse sur le coût mensuel et sur le plafond de mots-clés. Ces deux outils sont
 * donc en `SELON_ENTREES` : le devis (`estimateAddCost`, lu avec `loadAddCostBudget`) est calculé par le serveur dans `decider`
 * (lecture seule) ; seul un mot-clé qui n'ajoute rien (déjà suivi) a un coût exactement nul et s'exécute sans confirmation.
 * L'exécution ne passe aucun plafond de dépense : le service n'écrit que la ligne, le relevé payant est fait plus tard par le
 * worker, qui applique son propre plafond DataForSEO.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import type { SiteKeywordDto } from "@/lib/seo/site-keywords";
import { estimateAddCost, type AddCostEstimate } from "@/lib/seo/rank-cost-core";
import { MAX_COMPETITORS } from "@/lib/seo/sites-types";
import { competitorCreateSchema } from "@/lib/seo/sites-schemas";
import { formatUsd } from "@/lib/seo/superviseur/centre/lanceurs/plafond";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type DecisionPolitique, type OutilChat, type ResultatEchec, type ResultatExecution } from "../contrat";
import { borner, chargerSiteEcriture, chemins, cite, echecDepuisErreur, estEchec } from "./commun";

/**
 * Source inscrite sur les mots-clés ajoutés par le chat. `KeywordSource` est un type fermé (« manual » | « csv » | « gsc » |
 * « agent » | « serper ») que ce lot ne modifie pas : « agent » est la valeur existante pour « ajouté par une IA », elle permet de
 * distinguer ces mots-clés de ceux saisis à la main (« manual »). L'origine « chat » précise reste tracée par `SeoChatToolCall`.
 */
const SOURCE_CHAT = "agent" as const;

// ── Chargements à la demande (services qui touchent la base) ─────────────────

const chargerMotsCles = () => import("@/lib/seo/site-keywords");
const chargerSites = () => import("@/lib/seo/sites");
const chargerCout = () => import("@/lib/seo/rank-cost");
const chargerRequete = () => import("@/lib/serp");

const idSchema = (description: string) => z.string().min(1).max(100).describe(description);
const siteIdSchema = idSchema("Identifiant du site visé (celui de la conversation).");

/** Devis du premier relevé de `n` mots-clés, ou `null` si impossible à calculer (jamais d'exception). */
async function devisAjout(n: number, prisma: PrismaClient, now: Date): Promise<AddCostEstimate | null> {
  try {
    const { loadAddCostBudget } = await chargerCout();
    return estimateAddCost(n, await loadAddCostBudget({ prisma, now }));
  } catch (erreur) {
    console.error("[chat/mots-cles] devis du relevé impossible", erreur instanceof Error ? erreur.message : "erreur");
    return null;
  }
}

/** Phrase de devis : premier relevé, coût mensuel, budget restant, et les cas où le relevé ne sera pas lancé. */
function phraseDevis(est: AddCostEstimate): string {
  const parties = [
    `premier relevé estimé ${formatUsd(est.firstUsd)}`,
    `coût mensuel estimé ${formatUsd(est.monthlyUsd)}`,
    `budget restant du mois ${formatUsd(est.remainingUsd)} sur ${formatUsd(est.capUsd)}`,
  ];
  let texte = parties.join(", ");
  if (!est.configured) texte += ". DataForSEO n'est pas configuré : aucun relevé ne sera lancé tant qu'il ne l'est pas";
  else if (est.paused) texte += ". Plafond du mois atteint : aucun relevé avant le mois prochain";
  else if (est.firstExceedsRemaining) texte += ". Le premier relevé dépasse le budget restant : il ne sera lancé qu'en partie";
  if (est.monthlyAfterExceedsCap) texte += ". Le coût mensuel total dépasserait le plafond";
  return texte;
}

// ── 1. Ajouter un mot-clé suivi ──────────────────────────────────────────────

const schemaAjout = z.object({
  siteId: siteIdSchema,
  motCle: z.string().min(1).max(120).describe("Le mot-clé (requête Google) à suivre, tel que tapé par un internaute."),
  etiquettes: z.array(z.string().min(1).max(40)).max(20).nullable().describe("Étiquettes de classement (minuscules, 20 au plus), ou null."),
  pageCible: z.string().min(1).max(500).nullable().describe("Page du site visée : chemin commençant par « / » ou adresse http(s) complète, ou null."),
  ville: z.string().min(1).max(120).nullable().describe("Ville où mesurer la position (résolue par le serveur dans le pays du site), ou null pour le lieu du site."),
  langue: z.string().min(2).max(10).nullable().describe("Code de langue (ex. « fr »), ou null pour la langue du site."),
});

type EntreesAjout = z.infer<typeof schemaAjout>;

function itemDe(e: EntreesAjout) {
  return { query: e.motCle, tags: e.etiquettes ?? undefined, page: e.pageCible, city: e.ville, languageCode: e.langue };
}

export const ajouterMotCleSuivi = definirOutil({
  nom: "ajouter_mot_cle_suivi",
  libelle: "Ajout d'un mot-clé au suivi",
  description:
    "Ajoute un mot-clé au suivi des positions d'un site (écran Mots-clés). ÉCRITURE PAYANTE À TERME : le mot-clé déclenche un relevé de " +
    "positions payant (DataForSEO) au prochain passage du worker et compte dans le coût mensuel et dans la limite de mots-clés suivis. " +
    "Une confirmation de l'utilisateur est demandée avec le devis (premier relevé, coût mensuel, budget restant) calculé par le serveur ; " +
    "un mot-clé déjà suivi ne coûte rien et s'exécute sans confirmation (rien n'est créé en double). Un mot-clé déjà connu mais écarté est " +
    "remis en suivi. Renvoie le rapport (ajouté, remis en suivi, déjà suivi), l'identifiant du mot-clé et le chemin de l'écran.",
  genre: "ECRITURE",
  schema: schemaAjout,
  resumer: (e) => `Suivre le mot-clé ${cite(e.motCle, 60)}`,
  confirmation: {
    mode: "SELON_ENTREES",
    // LECTURE SEULE : `dryRun` du service (aucune écriture) puis devis. Le résumé de la carte vient d'ici, jamais du modèle.
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const { addSiteKeywords, MAX_SITE_KEYWORDS, QUERY_MIN } = await chargerMotsCles();
      const { QUERY_MAX } = await chargerRequete();
      let rapport;
      try {
        rapport = await addSiteKeywords(e.siteId, [itemDe(e)], { source: SOURCE_CHAT, dryRun: true });
      } catch (erreur) {
        return echecDepuisErreur(erreur);
      }
      if (rapport.tooShort) return echec("ENTREES_INVALIDES", `Le mot-clé doit faire au moins ${QUERY_MIN} caractères.`);
      if (rapport.invalid.length) return echec("ENTREES_INVALIDES", `Mot-clé, page cible, lieu ou langue invalide (mot-clé de ${QUERY_MAX} caractères au plus).`);
      if (rapport.overLimit.length) return echec("INDISPONIBLE", `Limite de ${MAX_SITE_KEYWORDS} mots-clés suivis atteinte : écartez-en avant d'en ajouter.`);

      const n = rapport.added + rapport.reactivated;
      const cible = `${cite(e.motCle, 60)} sur ${borner(site.name, 40)}`;
      if (n === 0) {
        return { confirmer: false, resume: `Mot-clé ${cible} déjà suivi : rien à ajouter`, coutEstimeUsd: 0, siteId: e.siteId };
      }
      const verbe = rapport.reactivated > 0 ? "Remettre en suivi" : "Suivre";
      const devis = await devisAjout(n, ctx.prisma, ctx.maintenant());
      if (!devis) {
        return { confirmer: true, resume: `${verbe} le mot-clé ${cible}. Coût du relevé non estimable : un relevé payant sera lancé au prochain passage du worker`, coutEstimeUsd: null, siteId: e.siteId };
      }
      return { confirmer: true, resume: `${verbe} le mot-clé ${cible} : ${phraseDevis(devis)}`, coutEstimeUsd: devis.firstUsd, siteId: e.siteId };
    },
  },
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const { addSiteKeyword } = await chargerMotsCles();
      const { normalizeQuery } = await chargerRequete();
      // Idempotent : un rejeu donne « déjà suivi », le service n'écrit aucune ligne en double. Plafond atteint (409), mot-clé trop court
      // ou invalide (400) : le service lève une HttpError, traduite en refus lisible.
      const rapport = await addSiteKeyword(e.siteId, itemDe(e), { source: SOURCE_CHAT });
      const lignes = await ctx.prisma.seoKeyword.findMany({
        where: { seoSiteId: e.siteId, query: normalizeQuery(e.motCle) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 5,
        select: { id: true, status: true, locationLabel: true },
      });
      const resume =
        rapport.added > 0
          ? "Mot-clé ajouté au suivi (premier relevé au prochain passage du worker)"
          : rapport.reactivated > 0
            ? "Mot-clé remis en suivi (relevé au prochain passage du worker)"
            : "Mot-clé déjà suivi : rien n'a été ajouté";
      return reussite(
        {
          motCle: e.motCle,
          ajoutes: rapport.added,
          remisEnSuivi: rapport.reactivated,
          dejaSuivis: rapport.alreadyTracked,
          tropCourts: rapport.tooShort,
          invalides: rapport.invalid.length,
          auDelaDeLaLimite: rapport.overLimit.length,
          avis: rapport.notice ?? null,
          motsCles: lignes.map((l) => ({ id: l.id, statut: l.status, lieu: l.locationLabel })),
          chemin: chemins.motsCles(e.siteId),
        },
        resume,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. Retirer un mot-clé suivi ──────────────────────────────────────────────

const schemaRetrait = z.object({
  siteId: siteIdSchema,
  motCleId: idSchema("Identifiant du mot-clé (donné par lister_mots_cles_et_concurrents)."),
});

export const retirerMotCleSuivi = definirOutil({
  nom: "retirer_mot_cle_suivi",
  libelle: "Retrait d'un mot-clé du suivi",
  description:
    "Retire un mot-clé du suivi d'un site : il passe au statut « écarté » et plus aucun relevé payant n'est lancé pour lui. RÉVERSIBLE et " +
    "sans confirmation : rien n'est supprimé, l'historique des positions est conservé, et `remettre_mot_cle_en_suivi` le remet en suivi. " +
    "Retire un seul lieu si la requête est suivie dans plusieurs lieux. Renvoie l'identifiant, le nouveau statut et le chemin de l'écran. " +
    "Retirer un mot-clé déjà écarté ne change rien.",
  genre: "ECRITURE",
  // Archivage réversible, historique conservé (`removeSiteKeyword` ne fait que passer le statut à REJECTED) et il ARRÊTE une dépense.
  confirmation: CONFIRMATION_JAMAIS,
  schema: schemaRetrait,
  resumer: (e) => `Retirer le mot-clé ${e.motCleId} du suivi`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const ligne = await ctx.prisma.seoKeyword.findFirst({ where: { id: e.motCleId, seoSiteId: e.siteId }, select: { id: true, query: true, status: true } });
    if (!ligne) return echec("INTROUVABLE", "Mot-clé introuvable pour ce site.");
    try {
      const dejaRetire = ligne.status === "REJECTED";
      if (!dejaRetire) {
        const { removeSiteKeyword } = await chargerMotsCles();
        await removeSiteKeyword(e.siteId, ligne.id);
      }
      return reussite(
        { id: ligne.id, motCle: ligne.query, statut: "REJECTED", dejaRetire, reversible: "remettre_mot_cle_en_suivi", chemin: chemins.motsCles(e.siteId) },
        dejaRetire ? "Mot-clé déjà retiré du suivi" : "Mot-clé retiré du suivi (historique conservé)",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. Remettre un mot-clé en suivi ──────────────────────────────────────────

export const remettreMotCleEnSuivi = definirOutil({
  nom: "remettre_mot_cle_en_suivi",
  libelle: "Remise d'un mot-clé en suivi",
  description:
    "Remet en suivi un mot-clé écarté (ou proposé) d'un site. ÉCRITURE PAYANTE À TERME : comme un ajout, le mot-clé redéclenche un relevé de " +
    "positions payant au prochain passage du worker et compte dans le coût mensuel et dans la limite de mots-clés suivis. Une confirmation " +
    "avec le devis est demandée ; un mot-clé déjà suivi ne coûte rien et ne change rien. L'historique des positions est conservé. " +
    "Renvoie l'identifiant, le statut et le chemin de l'écran.",
  genre: "ECRITURE",
  schema: schemaRetrait,
  resumer: (e) => `Remettre le mot-clé ${e.motCleId} en suivi`,
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const ligne = await ctx.prisma.seoKeyword.findFirst({ where: { id: e.motCleId, seoSiteId: e.siteId }, select: { query: true, status: true } });
      if (!ligne) return echec("INTROUVABLE", "Mot-clé introuvable pour ce site.");
      const cible = `${cite(ligne.query, 60)} sur ${borner(site.name, 40)}`;
      if (ligne.status === "TRACKED") return { confirmer: false, resume: `Mot-clé ${cible} déjà suivi : rien à faire`, coutEstimeUsd: 0, siteId: e.siteId };
      const { MAX_SITE_KEYWORDS } = await chargerMotsCles();
      const suivis = await ctx.prisma.seoKeyword.count({ where: { seoSiteId: e.siteId, status: "TRACKED" } });
      if (suivis >= MAX_SITE_KEYWORDS) return echec("INDISPONIBLE", `Limite de ${MAX_SITE_KEYWORDS} mots-clés suivis atteinte : écartez-en avant d'en suivre un autre.`);
      const devis = await devisAjout(1, ctx.prisma, ctx.maintenant());
      if (!devis) {
        return { confirmer: true, resume: `Remettre en suivi le mot-clé ${cible}. Coût du relevé non estimable : un relevé payant sera lancé au prochain passage du worker`, coutEstimeUsd: null, siteId: e.siteId };
      }
      return { confirmer: true, resume: `Remettre en suivi le mot-clé ${cible} : ${phraseDevis(devis)}`, coutEstimeUsd: devis.firstUsd, siteId: e.siteId };
    },
  },
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const ligne = await ctx.prisma.seoKeyword.findFirst({ where: { id: e.motCleId, seoSiteId: e.siteId }, select: { id: true, query: true, status: true } });
    if (!ligne) return echec("INTROUVABLE", "Mot-clé introuvable pour ce site.");
    try {
      const dejaSuivi = ligne.status === "TRACKED";
      if (!dejaSuivi) {
        // Même service que la route PATCH ; refuse (409) si la limite de mots-clés suivis est atteinte.
        const { updateSiteKeyword } = await chargerMotsCles();
        await updateSiteKeyword(e.siteId, ligne.id, { status: "TRACKED" });
      }
      return reussite(
        { id: ligne.id, motCle: ligne.query, statut: "TRACKED", dejaSuivi, chemin: chemins.motsCles(e.siteId) },
        dejaSuivi ? "Mot-clé déjà suivi : rien n'a changé" : "Mot-clé remis en suivi (relevé au prochain passage du worker)",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. Ajouter un concurrent ─────────────────────────────────────────────────

const schemaAjoutConcurrent = z.object({
  siteId: siteIdSchema,
  domaine: z.string().min(1).max(253).describe("Domaine du concurrent (ex. « concurrent.com » ; l'adresse complète est ramenée au domaine)."),
  nom: z.string().min(1).max(80).nullable().describe("Nom d'affichage du concurrent, ou null."),
});

/**
 * DÉCISION DE CONFIRMATION. Ajouter un concurrent n'écrit qu'UNE ligne (`SiteCompetitor`). Ce que le worker en fait ensuite :
 *  - veille du sitemap du concurrent, une fois par jour : lecture HTTP gratuite (`checkCompetitorSitemapsWeekly`) ;
 *  - historique mensuel du domaine : appels DataForSEO PAYANTS, mais seulement si `SEO_COMPETITOR_HISTORY_AUTO=1` (désactivé par
 *    défaut), plafonnés par le plafond mensuel DataForSEO, et sans devis disponible pour un ajout ;
 *  - analyses lancées à la demande (écart de liens, visibilité IA, écart de mots-clés) : elles ont leurs propres devis et leurs
 *    propres confirmations quand l'utilisateur les lance.
 * Donc : relevé automatique désactivé -> aucun coût, `confirmer: false` avec coût 0 ; activé -> l'ajout engage une dépense
 * récurrente non chiffrable (aucun devis) : confirmation avec coût `null` et résumé explicite.
 */
export const ajouterConcurrent = definirOutil({
  nom: "ajouter_concurrent",
  libelle: "Ajout d'un concurrent",
  description:
    "Ajoute un concurrent à la liste d'un site (écran Concurrents, 10 au plus). Le domaine est normalisé (sans protocole ni « www. »). " +
    "L'ajout n'écrit qu'une ligne et ne coûte rien en lui-même : le serveur surveille ensuite le sitemap du concurrent (gratuit). " +
    "Si le relevé mensuel automatique payant de l'historique des concurrents est activé sur ce serveur, une confirmation est demandée " +
    "(dépense récurrente non chiffrée) ; sinon l'ajout s'exécute sans confirmation. Refus lisible si le concurrent est déjà dans la liste, " +
    "si c'est le site lui-même ou si la limite est atteinte. Renvoie l'identifiant, le domaine retenu et le chemin de l'écran.",
  genre: "ECRITURE",
  schema: schemaAjoutConcurrent,
  resumer: (e) => `Ajouter le concurrent ${cite(e.domaine, 60)}`,
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const entree = competitorCreateSchema.safeParse({ domain: e.domaine, name: e.nom });
      if (!entree.success) return echec("ENTREES_INVALIDES", entree.error.issues[0]?.message ?? "Le domaine du concurrent est invalide.");
      const domaine = entree.data.domain;
      if (domaine === site.domain) return echec("ENTREES_INVALIDES", "Ce domaine est celui du site lui-même.");
      // Refus avant d'interroger l'utilisateur : doublon ou limite (le service les refuse aussi à l'exécution).
      if (await ctx.prisma.siteCompetitor.findUnique({ where: { siteId_domain: { siteId: e.siteId, domain: domaine } }, select: { id: true } })) {
        return echec("INDISPONIBLE", "Ce concurrent est déjà dans la liste.");
      }
      if ((await ctx.prisma.siteCompetitor.count({ where: { siteId: e.siteId } })) >= MAX_COMPETITORS) {
        return echec("INDISPONIBLE", `Un site suit ${MAX_COMPETITORS} concurrents au plus.`);
      }
      const { isCompetitorHistoryAutoEnabled } = await import("@/lib/seo/competitors-history");
      const cible = `${cite(domaine, 60)} à ${borner(site.name, 40)}`;
      if (isCompetitorHistoryAutoEnabled()) {
        return {
          confirmer: true,
          resume: `Ajouter le concurrent ${cible}. Le relevé mensuel automatique de l'historique des concurrents est activé : l'ajout engage des appels DataForSEO payants chaque mois, non chiffrés ici (plafond mensuel DataForSEO appliqué)`,
          coutEstimeUsd: null,
          siteId: e.siteId,
        };
      }
      return { confirmer: false, resume: `Ajouter le concurrent ${cible} (simple ligne, sans coût)`, coutEstimeUsd: 0, siteId: e.siteId };
    },
  },
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const entree = competitorCreateSchema.safeParse({ domain: e.domaine, name: e.nom });
    if (!entree.success) return echec("ENTREES_INVALIDES", entree.error.issues[0]?.message ?? "Le domaine du concurrent est invalide.");
    try {
      const { addCompetitor } = await chargerSites();
      // Anti-doublon, domaine du site lui-même et limite : refus 400/409 du service, traduits en refus lisibles.
      const concurrent = await addCompetitor(e.siteId, entree.data);
      return reussite({ id: concurrent.id, domaine: concurrent.domain, nom: concurrent.name, chemin: chemins.concurrents(e.siteId) }, "Concurrent ajouté à la liste");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 5. Retirer un concurrent ─────────────────────────────────────────────────

export const retirerConcurrent = definirOutil({
  nom: "retirer_concurrent",
  libelle: "Retrait d'un concurrent",
  description:
    "Retire un concurrent de la liste d'un site (suppression de la ligne). Une confirmation de l'utilisateur est TOUJOURS demandée : rien n'est " +
    "retiré avant sa réponse. Les historiques déjà relevés (instantanés mensuels, pages repérées) ne sont rattachés qu'au domaine et ne sont " +
    "pas effacés, et un ré-ajout du même domaine les retrouve ; le concurrent n'est simplement plus surveillé. Renvoie le domaine retiré et le " +
    "chemin de l'écran. Utilisez lister_mots_cles_et_concurrents pour trouver l'identifiant.",
  genre: "ECRITURE",
  // Décision de l'utilisateur : toute suppression passe par une confirmation. `SiteCompetitor` n'est la cible d'AUCUNE clé étrangère :
  // les relevés (`SeoCompetitorSnapshot`, `SeoCompetitorPage`) dépendent du Site et sont indexés par domaine ; seules les colonnes de
  // veille du sitemap sont perdues (relues au prochain contrôle). Le décideur LIT la ligne : introuvable => refus AVANT la carte.
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const ligne = await ctx.prisma.siteCompetitor.findFirst({ where: { id: e.concurrentId, siteId: e.siteId }, select: { domain: true } });
      if (!ligne) return echec("INTROUVABLE", "Concurrent introuvable pour ce site (déjà retiré ?).");
      return {
        confirmer: true,
        resume: `Retirer le concurrent ${cite(ligne.domain, 60)} de la liste de ${borner(site.name, 40)} (il ne sera plus surveillé ; historiques déjà relevés conservés)`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  schema: z.object({ siteId: siteIdSchema, concurrentId: idSchema("Identifiant du concurrent (donné par lister_mots_cles_et_concurrents).") }),
  resumer: (e) => `Retirer le concurrent ${e.concurrentId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const ligne = await ctx.prisma.siteCompetitor.findFirst({ where: { id: e.concurrentId, siteId: e.siteId }, select: { id: true, domain: true } });
    if (!ligne) return echec("INTROUVABLE", "Concurrent introuvable pour ce site (déjà retiré ?).");
    try {
      const { removeCompetitor } = await chargerSites();
      await removeCompetitor(e.siteId, ligne.id);
      return reussite({ id: ligne.id, domaine: ligne.domain, chemin: chemins.concurrents(e.siteId) }, "Concurrent retiré de la liste");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 6. Lister mots-clés ou concurrents ───────────────────────────────────────

export const listerMotsClesEtConcurrents = definirOutil({
  nom: "lister_mots_cles_et_concurrents",
  libelle: "Liste des mots-clés ou des concurrents",
  description:
    "Lit les mots-clés suivis OU les concurrents d'un site (champ « quoi »). Sert à retrouver les identifiants avant de retirer ou de remettre " +
    "en suivi. Pour les mots-clés : identifiant, requête, statut (TRACKED suivi, REJECTED écarté, PROPOSED proposé), lieu propre, dernière " +
    "position connue (mobile et ordinateur) et compteurs ; filtrable par statut et par texte. Pour les concurrents : identifiant, domaine, nom. " +
    "Lecture seule, gratuite, sans confirmation.",
  genre: "LECTURE",
  schema: z.object({
    siteId: siteIdSchema,
    quoi: z.enum(["mots_cles", "concurrents"]).describe("Ce qu'il faut lister."),
    statut: z.enum(["TRACKED", "REJECTED", "PROPOSED"]).nullable().describe("Mots-clés seulement : filtre sur le statut, ou null pour tous."),
    recherche: z.string().min(1).max(100).nullable().describe("Mots-clés seulement : texte contenu dans la requête, ou null."),
    limite: z.number().int().min(1).max(50).nullable().describe("Nombre maximal de lignes renvoyées (1 à 50, 20 si null)."),
  }),
  executer: async (e): Promise<ResultatExecution<Record<string, unknown>>> => {
    const limite = e.limite ?? 20;
    try {
      if (e.quoi === "concurrents") {
        const { listCompetitors } = await chargerSites();
        const lignes = await listCompetitors(e.siteId);
        return reussite(
          { concurrents: lignes.slice(0, limite).map((c) => ({ id: c.id, domaine: c.domain, nom: c.name })), total: lignes.length, chemin: chemins.concurrents(e.siteId) },
          `${Math.min(limite, lignes.length)} concurrent(s) sur ${lignes.length}`,
        );
      }
      const { listSiteKeywords } = await chargerMotsCles();
      const liste = await listSiteKeywords(e.siteId, { status: e.statut ?? undefined, search: e.recherche ?? undefined });
      const ligne = (k: SiteKeywordDto) => ({
        id: k.id,
        requete: k.query,
        statut: k.status,
        lieu: k.place,
        pageCible: k.page,
        dernierePosition: k.lastRank ? { semaine: k.lastRank.weekStart, mobile: k.lastRank.mobile ?? null, ordinateur: k.lastRank.desktop ?? null } : null,
      });
      return reussite(
        { motsCles: liste.keywords.slice(0, limite).map(ligne), total: liste.keywords.length, compteurs: liste.counts, chemin: chemins.motsCles(e.siteId) },
        `${Math.min(limite, liste.keywords.length)} mot(s)-clé(s) sur ${liste.keywords.length}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_MOTS_CLES: readonly OutilChat[] = [
  ajouterMotCleSuivi,
  retirerMotCleSuivi,
  remettreMotCleEnSuivi,
  ajouterConcurrent,
  retirerConcurrent,
  listerMotsClesEtConcurrents,
];

/**
 * Outils du chat : archivage, désarchivage et suppression d'un site, suppression d'un dossier de sites, déconnexion des sources
 * (WordPress, Search Console, GA4) (lot 4).
 *
 * Décision de l'utilisateur : le superviseur peut TOUT supprimer depuis le chat, mais chaque suppression, archivage ou
 * déconnexion passe par la carte de confirmation (résumé calculé ICI par le serveur, à partir de la base, jamais par le modèle).
 *
 * Écritures par les SERVICES qu'appellent les routes des écrans, jamais par une écriture Prisma directe :
 * - `src/lib/seo/sites.ts` : `setSiteArchived` (route `/api/seo/sites/[siteId]/archive`), `deleteSite` (DELETE
 *   `/api/seo/sites/[siteId]`), `deleteFolder` (DELETE `/api/seo/sites/folders/[folderId]`), `updateSite` (PATCH
 *   `/api/seo/sites/[siteId]`, pour retirer la propriété Search Console ou GA4), `listFolders` ;
 * - `src/lib/seo/wordpress/service.ts` : `deleteConnection` (DELETE `/api/seo/[siteId]/wordpress`).
 * Les services sont importés À LA DEMANDE (import dynamique) : ce module reste sans accès à la base à l'import. `ctx.prisma`
 * ne sert qu'aux lectures (existence, comptes) du décideur et des contrôles de l'exécution.
 *
 * Faits lus dans le code (et non supposés) :
 * - un site archivé n'est plus relevé ni analysé : relevés de positions (`rank-collect.ts`, `loadWeekPlan`), audits
 *   (`audit/job-queue.ts`), imports Search Console / GA4, alertes, rapports, autopilote filtrent tous `archivedAt: null` ;
 * - désarchiver relance donc des collectes PAYANTES : relevés DataForSEO des mots-clés suivis (devis `estimateAddCost`,
 *   comme `ajouter_mot_cle_suivi` ; le budget `loadAddCostBudget` ne compte que les sites non archivés) et visibilité IA
 *   planifiée (`ai-visibility/schedule.ts` : fréquence active et plafond `maxCostUsd` par relevé) ;
 * - supprimer un site emporte en cascade (`prisma/schema.prisma`, `onDelete: Cascade`) audits, tâches, idées,
 *   recommandations, alertes et leurs règles, rapports, concurrents, invites IA, données Search Console / GA4, annotations
 *   du site, connexion WordPress… ; CONSERVE détachés (`onDelete: SetNull`) les mots-clés et leurs relevés (orphelins,
 *   rattachables à un site recréé), les documents de rédaction et les conversations du chat ;
 * - `SiteFormSource` (source de formulaires du CRM) est en `onDelete: Restrict` : `deleteSite` viderait d'abord les audits
 *   par lots puis échouerait sur la clé étrangère. Le décideur ET l'exécution refusent donc avant tout appel au service ;
 * - retirer la propriété Search Console ou GA4 (`updateSite(id, { gscProperty: null })`, accepté par `sitePatchSchema`)
 *   PURGE les données importées de cette source (`purge.ts`, `PURGE_TABLES`), en arrière-plan, par lots.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { estimateAddCost, type AddCostEstimate } from "@/lib/seo/rank-cost-core";
import { sitePatchSchema } from "@/lib/seo/sites-schemas";
import { CHAT_LIMITS } from "../../types";
import { definirOutil, echec, reussite, type OutilChat, type ResultatEchec } from "../contrat";
import { borner, chemins, cite, dollars, echecDepuisErreur, estEchec } from "./commun";

// ── Chargements à la demande (services qui touchent la base) ─────────────────

const chargerSites = () => import("@/lib/seo/sites");
const chargerWordPress = () => import("@/lib/seo/wordpress/service");
const chargerCout = () => import("@/lib/seo/rank-cost");

const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation quand elle est rattachée à un site).");
const RESUME_MAX = CHAT_LIMITS.toolSummaryMaxChars;
const NOM_MAX = 50;
const DOMAINE_MAX = 60;

const MESSAGE_SITE_INCONNU = "Ce site n'existe pas (ou a déjà été supprimé).";
const MESSAGE_DEJA_ARCHIVE = "Ce site est déjà archivé : rien à faire.";
const MESSAGE_NON_ARCHIVE = "Ce site n'est pas archivé : rien à désarchiver.";
const MESSAGE_SOURCE_FORMULAIRES =
  "Une source de formulaires du CRM (demandes reçues dans CRM › Demandes) est rattachée à ce site : il ne peut pas être supprimé tant qu'elle existe. " +
  "Elle doit d'abord être détachée par un administrateur (aucun écran ne le permet aujourd'hui). Proposez plutôt d'archiver le site.";

/** « 1 audit », « 3 audits » (0 au singulier, comme en français). */
const nb = (n: number, singulier: string, pluriel = `${singulier}s`) => `${n} ${n > 1 ? pluriel : singulier}`;

/** « « Nom » (domaine) », bornés pour tenir dans le résumé de la carte (le nom lu en base est cité par `cite`). */
const designationSite = (site: { name: string; domain: string }) => `${cite(site.name, NOM_MAX)} (${borner(site.domain, DOMAINE_MAX)})`;

/** Arrondi au millionième de dollar (évite les restes de virgule flottante sans perdre la précision du devis, qui peut valoir quelques cents). */
const arrondi = (usd: number) => Math.round(usd * 1e6) / 1e6;

interface SiteLu {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly archivedAt: Date | null;
}

/** Site existant (archivé ou non), lecture seule ; sinon refus `INTROUVABLE`. */
async function lireSite(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true } });
  return site ?? echec("INTROUVABLE", MESSAGE_SITE_INCONNU);
}

const compterMotsClesSuivis = (prisma: PrismaClient, siteId: string) => prisma.seoKeyword.count({ where: { seoSiteId: siteId, status: "TRACKED" } });

// ── 1. Archiver ───────────────────────────────────────────────

/** Contrôle commun (décision et exécution) : le site existe et n'est pas encore archivé. */
async function controlerArchivage(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await lireSite(prisma, siteId);
  if (estEchec(site)) return site;
  return site.archivedAt ? echec("INDISPONIBLE", MESSAGE_DEJA_ARCHIVE) : site;
}

export const archiverSite = definirOutil({
  nom: "archiver_site",
  libelle: "Archivage d'un site",
  description:
    "Archive un site : il n'est plus relevé ni analysé (plus de relevés de positions, d'audits, d'imports Search Console / GA4, d'alertes, de rapports ni d'autopilote) " +
    "et ses modifications sont refusées, mais tout son historique est CONSERVÉ. Réversible avec desarchiver_site. " +
    "C'est la bonne réponse quand l'utilisateur veut seulement arrêter de suivre un site : proposez-la avant supprimer_site. " +
    "L'utilisateur confirme à l'écran avant toute exécution (résumé écrit par le serveur). Refusé si le site est déjà archivé.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Lecture seule : le site et le nombre de mots-clés suivis, pour le résumé de la carte.
    decider: async (e, ctx) => {
      const site = await controlerArchivage(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const suivis = await compterMotsClesSuivis(ctx.prisma, site.id);
      const verbe = suivis > 1 ? "ne seront plus relevés" : "ne sera plus relevé";
      const resume =
        `Archiver le site ${designationSite(site)}, réversible : ${nb(suivis, "mot-clé suivi", "mots-clés suivis")} ${verbe}, ` +
        "plus d'audit, d'import Search Console / GA4, d'alerte ni de rapport ; historique conservé, modifications refusées jusqu'au désarchivage.";
      return { confirmer: true, resume: borner(resume, RESUME_MAX), coutEstimeUsd: 0, siteId: site.id };
    },
  },
  resumer: (e) => `Archiver le site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await controlerArchivage(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const { setSiteArchived } = await chargerSites();
      const dto = await setSiteArchived(site.id, true);
      return reussite({ siteId: dto.id, archive: dto.archived, archiveLe: dto.archivedAt, chemin: chemins.parametresSeo(dto.id) }, "Site archivé (réversible).");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. Désarchiver ────────────────────────────────────────────

/** Contrôle commun (décision et exécution) : le site existe et est archivé. */
async function controlerDesarchivage(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await lireSite(prisma, siteId);
  if (estEchec(site)) return site;
  return site.archivedAt ? site : echec("INDISPONIBLE", MESSAGE_NON_ARCHIVE);
}

/** Devis du premier relevé des mots-clés suivis (lecture seule, aucun appel DataForSEO) ; `null` si le budget est illisible. */
async function devisRelance(n: number, prisma: PrismaClient, now: Date): Promise<AddCostEstimate | null> {
  try {
    const { loadAddCostBudget } = await chargerCout();
    return estimateAddCost(n, await loadAddCostBudget({ prisma, now }));
  } catch (erreur) {
    console.error("[chat/suppressions-sites] devis du relevé impossible", erreur instanceof Error ? erreur.message : "erreur");
    return null;
  }
}

/** Plafond d'un relevé de visibilité IA PLANIFIÉ (fréquence active et plafond fixé, comme `ai-visibility/schedule.ts`), sinon `null`. */
async function visibiliteIaPlanifiee(prisma: PrismaClient, siteId: string): Promise<number | null> {
  const planif = await prisma.seoAiVisibilitySchedule.findUnique({ where: { siteId }, select: { frequency: true, maxCostUsd: true } });
  return planif && planif.frequency !== "none" && planif.maxCostUsd !== null ? planif.maxCostUsd : null;
}

export const desarchiverSite = definirOutil({
  nom: "desarchiver_site",
  libelle: "Désarchivage d'un site",
  description:
    "Désarchive un site : ses collectes reprennent, dont des collectes PAYANTES (relevés de positions DataForSEO de ses mots-clés suivis au prochain passage du worker, " +
    "visibilité IA si elle est planifiée). Quand il y a une dépense à prévoir, l'utilisateur confirme à l'écran avec le coût estimé par le serveur ; sans mot-clé suivi ni " +
    "visibilité IA planifiée, le désarchivage est gratuit et s'exécute sans confirmation. Refusé si le site n'est pas archivé.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Lecture seule : mots-clés suivis, devis du premier relevé, planification de la visibilité IA.
    decider: async (e, ctx) => {
      const site = await controlerDesarchivage(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const [suivis, iaUsd] = await Promise.all([compterMotsClesSuivis(ctx.prisma, site.id), visibiliteIaPlanifiee(ctx.prisma, site.id)]);
      const cible = `Désarchiver le site ${designationSite(site)}`;
      if (suivis === 0 && iaUsd === null) {
        return { confirmer: false, resume: `${cible} : aucun mot-clé suivi ni visibilité IA planifiée, aucune collecte payante relancée.`, coutEstimeUsd: 0, siteId: site.id };
      }
      const parties: string[] = [];
      let cout: number | null = 0;
      if (suivis > 0) {
        const devis = await devisRelance(suivis, ctx.prisma, ctx.maintenant());
        if (devis) {
          parties.push(`relevés PAYANTS de ${nb(suivis, "mot-clé suivi", "mots-clés suivis")} (premier relevé estimé ${dollars(devis.firstUsd)}, puis environ ${dollars(devis.monthlyUsd)} par mois)`);
          cout += devis.firstUsd;
        } else {
          parties.push(`relevés PAYANTS de ${nb(suivis, "mot-clé suivi", "mots-clés suivis")} (coût non estimable)`);
          cout = null;
        }
      }
      if (iaUsd !== null) {
        parties.push(`visibilité IA planifiée (${dollars(iaUsd)} au plus par relevé)`);
        if (cout !== null) cout += iaUsd;
      }
      const total = cout === null ? null : arrondi(cout);
      const suffixe = total === null ? "" : ` Coût estimé : ${dollars(total)}.`;
      const resume = `${cible} : les collectes reprennent, dont ${parties.join(" et ")}.${suffixe}`;
      return { confirmer: true, resume: borner(resume, RESUME_MAX), coutEstimeUsd: total, siteId: site.id };
    },
  },
  resumer: (e) => `Désarchiver le site ${e.siteId}`,
  // Aucune dépense ici : le service ne fait que retirer la date d'archivage ; les relevés payants sont faits plus tard par le
  // worker, qui applique son propre plafond DataForSEO (et la visibilité IA, son plafond par relevé).
  executer: async (e, ctx) => {
    const site = await controlerDesarchivage(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const { setSiteArchived } = await chargerSites();
      const dto = await setSiteArchived(site.id, false);
      return reussite({ siteId: dto.id, archive: dto.archived, chemin: chemins.parametresSeo(dto.id) }, "Site désarchivé : les collectes reprennent.");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. Supprimer un site ──────────────────────────────────────

interface DonneesSite {
  // Supprimées en cascade.
  readonly audits: number;
  readonly taches: number;
  readonly recommandations: number;
  readonly idees: number;
  readonly alertes: number;
  readonly concurrents: number;
  readonly reglesAlerte: number;
  readonly rapports: number;
  readonly invitesIa: number;
  readonly joursSearchConsole: number;
  readonly lignesGa4: number;
  readonly annotations: number;
  readonly wordpress: number;
  // Conservées, détachées du site (SetNull).
  readonly motsCles: number;
  readonly releves: number;
  readonly documents: number;
  readonly conversations: number;
  readonly listesMotsCles: number;
  readonly depensesIa: number;
  readonly produits: number;
}

/** Comptes de ce que la suppression emporte et de ce qu'elle laisse détaché (lecture seule). */
async function compterDonneesSite(prisma: PrismaClient, siteId: string): Promise<DonneesSite> {
  const w = { where: { siteId } };
  const [
    audits,
    taches,
    recommandations,
    idees,
    alertes,
    concurrents,
    reglesAlerte,
    rapports,
    invitesIa,
    joursSearchConsole,
    lignesGa4,
    annotations,
    wordpress,
    motsCles,
    releves,
    documents,
    conversations,
    listesMotsCles,
    depensesIa,
    produits,
  ] = await Promise.all([
    prisma.siteAudit.count(w),
    prisma.seoTask.count(w),
    prisma.seoRecommendation.count(w),
    prisma.seoIdea.count(w),
    prisma.seoAlert.count(w),
    prisma.siteCompetitor.count(w),
    prisma.seoAlertRule.count(w),
    prisma.seoReport.count(w),
    prisma.seoAiPrompt.count(w),
    prisma.gscDay.count(w),
    prisma.ga4DailyPage.count(w),
    prisma.seoChartAnnotation.count(w),
    prisma.seoWordPressConnection.count(w),
    prisma.seoKeyword.count({ where: { seoSiteId: siteId } }),
    prisma.seoRankCheck.count(w),
    prisma.seoWritingDocument.count(w),
    prisma.seoChatConversation.count(w),
    prisma.seoKeywordList.count(w),
    prisma.seoAiSpend.count(w),
    prisma.product.count(w),
  ]);
  return {
    audits, taches, recommandations, idees, alertes, concurrents, reglesAlerte, rapports, invitesIa, joursSearchConsole, lignesGa4, annotations, wordpress,
    motsCles, releves, documents, conversations, listesMotsCles, depensesIa, produits,
  };
}

/**
 * Résumé de la carte (≤ 400 caractères) : site nommé, « irréversible », ce qui est PERDU (chiffres les plus parlants d'abord, autant
 * qu'il en tient), puis ce qui est CONSERVÉ détaché (toujours affiché, par honnêteté).
 */
export function resumeSuppressionSite(site: { name: string; domain: string }, d: DonneesSite): string {
  const tete = `Supprimer DÉFINITIVEMENT le site ${designationSite(site)}, irréversible. Perdus : `;
  const perdus = [
    d.audits && nb(d.audits, "audit"),
    d.taches && nb(d.taches, "tâche"),
    d.recommandations && nb(d.recommandations, "recommandation"),
    d.idees && nb(d.idees, "idée"),
    d.alertes && nb(d.alertes, "alerte"),
    d.concurrents && nb(d.concurrents, "concurrent"),
    d.reglesAlerte && nb(d.reglesAlerte, "règle d'alerte", "règles d'alerte"),
    d.rapports && nb(d.rapports, "rapport"),
    d.invitesIa && nb(d.invitesIa, "invite IA", "invites IA"),
    d.joursSearchConsole && nb(d.joursSearchConsole, "jour Search Console", "jours Search Console"),
    d.lignesGa4 && nb(d.lignesGa4, "ligne GA4", "lignes GA4"),
    d.annotations && nb(d.annotations, "annotation"),
    d.wordpress && "la liaison WordPress",
  ].filter((p): p is string => typeof p === "string");
  // Essentiel d'abord : mots-clés et documents (toujours nommés). Les autres données détachées viennent ensuite ; si le résumé ne
  // tient pas avec elles, elles sont regroupées dans « et d'autres données détachées » (sans jamais retirer les deux premières).
  const essentiels = [
    d.motsCles && `${nb(d.motsCles, "mot-clé", "mots-clés")} (orphelins, avec ${nb(d.releves, "relevé")})`,
    d.documents && nb(d.documents, "document de rédaction", "documents de rédaction"),
  ].filter((p): p is string => typeof p === "string");
  const autres = [
    d.conversations && nb(d.conversations, "conversation du chat", "conversations du chat"),
    d.listesMotsCles && nb(d.listesMotsCles, "liste de mots-clés", "listes de mots-clés"),
    d.depensesIa && nb(d.depensesIa, "dépense IA", "dépenses IA"),
    d.produits && nb(d.produits, "produit"),
  ].filter((p): p is string => typeof p === "string");
  const pied = (conserves: string[]) =>
    conserves.length ? ` Conservés, détachés du site : ${conserves.join(", ")}.` : " Aucun mot-clé ni document à conserver.";
  const fin = " et les autres données du site.";
  const milieuMin = "toutes les données du site (réglages, historique).";
  const piedComplet = pied([...essentiels, ...autres]);
  const piedFinal =
    `${tete}${milieuMin}${piedComplet}`.length <= RESUME_MAX || autres.length === 0
      ? piedComplet
      : pied([...essentiels, "et d'autres données détachées"]);
  let corps = "";
  for (const p of perdus) {
    const essai = corps ? `${corps}, ${p}` : p;
    if (`${tete}${essai}${fin}${piedFinal}`.length > RESUME_MAX) break;
    corps = essai;
  }
  const milieu = corps ? `${corps}${fin}` : milieuMin;
  return borner(`${tete}${milieu}${piedFinal}`, RESUME_MAX);
}

/** Contrôle commun (décision et exécution) : le site existe et aucune source de formulaires (Restrict) ne le retient. */
async function controlerSuppressionSite(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await lireSite(prisma, siteId);
  if (estEchec(site)) return site;
  if ((await prisma.siteFormSource.count({ where: { siteId: site.id } })) > 0) return echec("INDISPONIBLE", MESSAGE_SOURCE_FORMULAIRES);
  return site;
}

export const supprimerSite = definirOutil({
  nom: "supprimer_site",
  libelle: "Suppression définitive d'un site",
  description:
    "Supprime DÉFINITIVEMENT un site et son historique : IRRÉVERSIBLE. Si l'utilisateur veut seulement arrêter de suivre le site, proposez D'ABORD archiver_site (réversible, historique conservé). " +
    "Emporte audits, tâches, idées, recommandations, alertes et règles, rapports, concurrents, invites IA, données Search Console / GA4, annotations du site, liaison WordPress " +
    "et les PDF de rapports ; conserve, détachés du site, ses mots-clés et leurs relevés (orphelins, rattachables à un autre site), ses documents de rédaction, ses listes de mots-clés (elles deviennent des listes globales), " +
    "ses dépenses IA, ses produits et les conversations du chat " +
    "(une conversation rattachée à ce site, celle-ci comprise, devient une discussion générale). Un audit en cours est annulé. " +
    "L'utilisateur confirme à l'écran avant toute exécution (le résumé chiffré de ce qui sera perdu est écrit par le serveur). " +
    "Refusé si une source de formulaires du CRM est rattachée au site.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Lecture seule : le site, la source de formulaires (Restrict) et les comptes de ce qui sera perdu ou conservé.
    decider: async (e, ctx) => {
      const site = await controlerSuppressionSite(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const donnees = await compterDonneesSite(ctx.prisma, site.id);
      return { confirmer: true, resume: resumeSuppressionSite(site, donnees), coutEstimeUsd: 0, siteId: site.id };
    },
  },
  resumer: (e) => `Supprimer définitivement le site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await controlerSuppressionSite(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const { deleteSite } = await chargerSites();
      await deleteSite(site.id);
      return reussite({ siteId: site.id, supprime: true, nom: site.name, domaine: site.domain, chemin: "/seo" }, "Site supprimé définitivement.");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. Dossiers de sites ──────────────────────────────────────

const MESSAGE_DOSSIER_GLOBAL =
  "Les dossiers de sites sont communs à tous les sites : supprimez-le depuis une discussion générale (non rattachée à un site).";

export const listerDossiersSites = definirOutil({
  nom: "lister_dossiers_sites",
  libelle: "Lecture des dossiers de sites",
  description: "Liste les dossiers de classement des sites (communs à tous les sites) : identifiant, nom et nombre de sites (archivés compris). Sert à trouver l'identifiant d'un dossier.",
  genre: "LECTURE",
  schema: z.object({}),
  executer: async () => {
    const { listFolders } = await chargerSites();
    const dossiers = (await listFolders()).map((f) => ({ id: f.id, nom: f.name, nombreSites: f.siteCount }));
    return reussite({ dossiers }, `${nb(dossiers.length, "dossier")} lu${dossiers.length > 1 ? "s" : ""}`);
  },
});

/** Contrôle commun (décision et exécution) : discussion générale, dossier existant. */
async function controlerDossier(prisma: PrismaClient, siteConversation: string | null, dossierId: string) {
  if (siteConversation !== null) return echec("NON_AUTORISE", MESSAGE_DOSSIER_GLOBAL);
  const dossier = await prisma.siteFolder.findUnique({ where: { id: dossierId }, select: { id: true, name: true, _count: { select: { sites: true } } } });
  return dossier ?? echec("INTROUVABLE", "Ce dossier n'existe pas (ou a déjà été supprimé).");
}

export const supprimerDossierSites = definirOutil({
  nom: "supprimer_dossier_sites",
  libelle: "Suppression d'un dossier de sites",
  description:
    "Supprime un dossier de classement des sites (identifiant donné par lister_dossiers_sites). Ses sites passent « Sans dossier » : aucun site ni aucune donnée n'est supprimé. " +
    "Le dossier est commun à tous les sites : refusé dans une discussion rattachée à un site. L'utilisateur confirme à l'écran avant toute exécution.",
  genre: "ECRITURE",
  schema: z.object({ dossierId: z.string().min(1).max(64).describe("Identifiant du dossier à supprimer (voir lister_dossiers_sites).") }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Lecture seule : nom du dossier et nombre de sites.
    decider: async (e, ctx) => {
      const dossier = await controlerDossier(ctx.prisma, ctx.siteId, e.dossierId);
      if (estEchec(dossier)) return dossier;
      const n = dossier._count.sites;
      const resume = `Supprimer le dossier ${cite(dossier.name, 60)} : ${nb(n, "site passe", "sites passent")} « Sans dossier » ; aucun site ni aucune donnée n'est supprimé.`;
      return { confirmer: true, resume, coutEstimeUsd: 0, siteId: null };
    },
  },
  resumer: (e) => `Supprimer le dossier de sites ${e.dossierId}`,
  executer: async (e, ctx) => {
    const dossier = await controlerDossier(ctx.prisma, ctx.siteId, e.dossierId);
    if (estEchec(dossier)) return dossier;
    try {
      const { deleteFolder } = await chargerSites();
      await deleteFolder(dossier.id);
      return reussite({ dossierId: dossier.id, supprime: true, sitesSansDossier: dossier._count.sites, chemin: "/seo" }, "Dossier supprimé ; ses sites sont « Sans dossier ».");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 5. Déconnecter WordPress ──────────────────────────────────

/**
 * Contrôle commun (décision et exécution) : le site existe (archivé accepté : le service permet de retirer la connexion d'un site
 * archivé) et une liaison existe. Ne lit QUE l'identifiant de la ligne : jamais `credentialsEnc` ni aucun autre champ.
 */
async function controlerWordPress(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await lireSite(prisma, siteId);
  if (estEchec(site)) return site;
  const liaison = await prisma.seoWordPressConnection.findUnique({ where: { siteId: site.id }, select: { id: true } });
  return liaison ? site : echec("INTROUVABLE", "Aucune liaison WordPress n'est configurée pour ce site : rien à déconnecter.");
}

export const deconnecterWordpress = definirOutil({
  nom: "deconnecter_wordpress",
  libelle: "Déconnexion de WordPress",
  description:
    "Retire la liaison WordPress d'un site (adresse et identifiants enregistrés). La publication automatique d'articles vers WordPress ne fonctionnera plus tant qu'elle n'est pas " +
    "reconfigurée dans Paramètres › WordPress. L'utilisateur confirme à l'écran avant toute exécution. Ne renvoie jamais d'identifiant.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const site = await controlerWordPress(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const resume =
        `Retirer la liaison WordPress du site ${designationSite(site)} : la publication automatique d'articles ne fonctionnera plus tant qu'elle n'est pas reconfigurée (Paramètres › WordPress).`;
      return { confirmer: true, resume: borner(resume, RESUME_MAX), coutEstimeUsd: 0, siteId: site.id };
    },
  },
  resumer: (e) => `Retirer la liaison WordPress du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await controlerWordPress(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    try {
      const { deleteConnection } = await chargerWordPress();
      await deleteConnection(site.id);
      return reussite({ siteId: site.id, wordpressRelie: false, chemin: chemins.parametresSeo(site.id) }, "Liaison WordPress retirée.");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 6. Déconnecter Search Console / GA4 ───────────────────────

type SourceDonnees = "GSC" | "GA4";

interface SiteSource extends SiteLu {
  readonly propriete: string;
}

/**
 * Contrôle commun (décision et exécution) : le site existe et a une propriété pour cette source. Un site archivé est accepté,
 * comme sur l'écran (la section « Sources de données » des paramètres reste modifiable) et dans `updateSite`.
 */
async function controlerSource(prisma: PrismaClient, siteId: string, source: SourceDonnees): Promise<SiteSource | ResultatEchec> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, archivedAt: true, gscProperty: true, ga4PropertyId: true },
  });
  if (!site) return echec("INTROUVABLE", MESSAGE_SITE_INCONNU);
  const propriete = ((source === "GSC" ? site.gscProperty : site.ga4PropertyId) ?? "").trim();
  if (!propriete) {
    return echec("INDISPONIBLE", source === "GSC" ? "Aucune propriété Search Console n'est reliée à ce site : rien à déconnecter." : "Aucune propriété GA4 n'est reliée à ce site : rien à déconnecter.");
  }
  return { id: site.id, name: site.name, domain: site.domain, archivedAt: site.archivedAt, propriete };
}

/** Retire la propriété par le service de l'écran (`updateSite`, patch validé par `sitePatchSchema`) : la purge part en arrière-plan. */
async function retirerPropriete(siteId: string, source: SourceDonnees) {
  const { updateSite } = await chargerSites();
  const patch = sitePatchSchema.parse(source === "GSC" ? { gscProperty: null } : { ga4PropertyId: null });
  return updateSite(siteId, patch);
}

export const deconnecterSearchConsole = definirOutil({
  nom: "deconnecter_search_console",
  libelle: "Déconnexion de Search Console",
  description:
    "Retire la propriété Search Console d'un site. ATTENTION : les données Search Console déjà importées pour ce site sont SUPPRIMÉES (purge en arrière-plan, irréversible) " +
    "et les imports s'arrêtent jusqu'à ce qu'une propriété soit reliée de nouveau (réimport complet). L'utilisateur confirme à l'écran avec le nombre de lignes purgées.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const site = await controlerSource(ctx.prisma, e.siteId, "GSC");
      if (estEchec(site)) return site;
      const w = { where: { siteId: site.id } };
      // Tables purgées pour la source GSC (`PURGE_TABLES.GSC` de `purge.ts`).
      const [jours, requetes, pages, pays, lignes, courbes] = await Promise.all([
        ctx.prisma.gscDay.count(w),
        ctx.prisma.gscQueryDay.count(w),
        ctx.prisma.gscPageDay.count(w),
        ctx.prisma.gscCountryDay.count(w),
        ctx.prisma.gscRow.count(w),
        ctx.prisma.seoCtrCurve.count(w),
      ]);
      const detail = requetes + pages + pays + lignes;
      const courbe = courbes > 0 ? ", la courbe de clics" : "";
      const resume =
        `Déconnecter Search Console du site ${designationSite(site)} : données importées SUPPRIMÉES, irréversible (${nb(jours, "jour de synthèse", "jours de synthèse")}, ` +
        `${nb(detail, "ligne détaillée", "lignes détaillées")}${courbe}). Imports arrêtés jusqu'à une nouvelle propriété (réimport complet).`;
      return { confirmer: true, resume: borner(resume, RESUME_MAX), coutEstimeUsd: 0, siteId: site.id };
    },
  },
  resumer: (e) => `Déconnecter Search Console du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await controlerSource(ctx.prisma, e.siteId, "GSC");
    if (estEchec(site)) return site;
    try {
      const detail = await retirerPropriete(site.id, "GSC");
      return reussite(
        { siteId: detail.id, proprieteSearchConsole: detail.gscProperty, purgeEnCours: detail.purging?.gsc ?? false, chemin: chemins.parametresSeo(detail.id) },
        "Search Console déconnectée ; suppression des données importées en cours.",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const deconnecterGa4 = definirOutil({
  nom: "deconnecter_ga4",
  libelle: "Déconnexion de GA4",
  description:
    "Retire la propriété Google Analytics 4 d'un site. ATTENTION : les données GA4 déjà importées pour ce site sont SUPPRIMÉES (purge en arrière-plan, irréversible) " +
    "et les imports s'arrêtent jusqu'à ce qu'une propriété soit reliée de nouveau (réimport complet). L'utilisateur confirme à l'écran avec le nombre de lignes purgées.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const site = await controlerSource(ctx.prisma, e.siteId, "GA4");
      if (estEchec(site)) return site;
      // Table purgée pour la source GA4 (`PURGE_TABLES.GA4` de `purge.ts`).
      const lignes = await ctx.prisma.ga4DailyPage.count({ where: { siteId: site.id } });
      const resume =
        `Déconnecter GA4 du site ${designationSite(site)} : données importées SUPPRIMÉES, irréversible (${nb(lignes, "ligne GA4", "lignes GA4")} par page et par jour). ` +
        "Imports arrêtés jusqu'à une nouvelle propriété (réimport complet).";
      return { confirmer: true, resume: borner(resume, RESUME_MAX), coutEstimeUsd: 0, siteId: site.id };
    },
  },
  resumer: (e) => `Déconnecter GA4 du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await controlerSource(ctx.prisma, e.siteId, "GA4");
    if (estEchec(site)) return site;
    try {
      const detail = await retirerPropriete(site.id, "GA4");
      return reussite(
        { siteId: detail.id, proprieteGa4: detail.ga4PropertyId, purgeEnCours: detail.purging?.ga4 ?? false, chemin: chemins.parametresSeo(detail.id) },
        "GA4 déconnecté ; suppression des données importées en cours.",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_SUPPRESSIONS_SITES: readonly OutilChat[] = [
  archiverSite,
  desarchiverSite,
  supprimerSite,
  listerDossiersSites,
  supprimerDossierSites,
  deconnecterWordpress,
  deconnecterSearchConsole,
  deconnecterGa4,
];

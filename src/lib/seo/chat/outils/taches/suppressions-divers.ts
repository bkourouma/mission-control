/**
 * Outils du chat : suppressions diverses d'un site (listes de mots-clés et leurs éléments, invites de visibilité dans les IA,
 * contrôles d'audit personnalisés, entrées de la liste de désaveu) et les lectures qui permettent de retrouver les identifiants.
 *
 * Décision de l'utilisateur : le superviseur peut tout supprimer depuis le chat, AVEC confirmation. Chaque suppression est donc
 * une écriture en `SELON_ENTREES` : le décideur LIT l'objet (en base, avec `ctx.prisma`), refuse AVANT la carte quand l'objet est
 * introuvable ou n'appartient pas au site, puis exige la confirmation (`confirmer: true`, coût 0) avec un résumé chiffré de ce
 * qui sera perdu. Rien n'est supprimé avant la réponse de l'utilisateur.
 *
 * Chaque suppression passe par le SERVICE qu'appelle la route de l'écran (jamais d'écriture Prisma directe). Les services sont
 * importés À LA DEMANDE (import dynamique) : ce module n'accède pas à la base à l'import.
 *
 * Hors périmètre volontaire (secrets) : clé de vérification IndexNow (`indexnow/cle`) et clé de vitesse réelle (`vitesse-reelle`).
 * Les autres suppressions sont couvertes par d'autres fichiers du chat (tâches, cartes, annotations, concurrents, sites, dossiers,
 * projets, documents de rédaction, règles d'alerte, rapports, règles d'automatisation du centre).
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { definirOutil, echec, reussite, type DecisionPolitique, type OutilChat, type ResultatEchec } from "../contrat";
import { borner, chargerSiteEcriture, cite, chemins, echecDepuisErreur, estEchec } from "./commun";

// ── Chargements à la demande (services qui touchent la base) ─────────────────

const chargerListes = () => import("@/lib/seo/keywords-research/lists");
const chargerInvites = () => import("@/lib/seo/ai-visibility/service");
const chargerControles = () => import("@/lib/seo/audit/custom-checks");
const chargerReevaluation = () => import("@/lib/seo/audit/checks-logic-recalc");
const chargerDesaveu = () => import("@/lib/seo/backlinks/disavow-store");

const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation).");
const idSchema = (description: string) => z.string().min(1).max(100).describe(description);
const LIMITE = z.number().int().min(1).max(50).nullable().describe("Nombre maximal de lignes renvoyées (1 à 50, 20 si null).");

/** Site existant, pour une LECTURE (un site archivé se lit). */
async function chargerSiteLecture(prisma: PrismaClient, siteId: string): Promise<{ id: string } | ResultatEchec> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  return site ?? echec("INTROUVABLE", "Ce site n'existe pas.");
}

const accord = (n: number, singulier: string, pluriel: string) => `${n} ${n > 1 ? pluriel : singulier}`;

const AVERTISSEMENT =
  "Suppression définitive : l'utilisateur doit confirmer à l'écran avant toute exécution (le résumé de la carte est écrit par le serveur, rien n'est supprimé avant sa réponse). ";

// ══ 1. Listes de mots-clés ═══════════════════════════════════════════════════

/** Liste de CE site (jamais une liste globale sans site) avec le nombre d'éléments. */
async function controlerListe(prisma: PrismaClient, siteId: string, listId: string) {
  const liste = await prisma.seoKeywordList.findFirst({
    where: { id: listId, siteId },
    select: { id: true, name: true, _count: { select: { items: true } } },
  });
  return liste ?? echec("INTROUVABLE", "Cette liste n'existe pas pour ce site.");
}

export const listerListesMotsCles = definirOutil({
  nom: "lister_listes_mots_cles",
  libelle: "Lecture des listes de mots-clés enregistrées",
  description:
    "Liste les listes de mots-clés enregistrées d'un site : identifiant, nom, nombre de mots-clés, dernière modification. " +
    "Sert à retrouver l'identifiant d'une liste avant de la supprimer ou d'en retirer un mot-clé. Lecture seule, gratuite, sans confirmation.",
  genre: "LECTURE",
  schema: z.object({ siteId: SITE_ID, limite: LIMITE }),
  executer: async (e, ctx) => {
    const site = await chargerSiteLecture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const limite = e.limite ?? 20;
    try {
      const { listKeywordLists, MAX_LISTS_PER_SITE } = await chargerListes();
      const listes = await listKeywordLists(site.id);
      return reussite(
        {
          listes: listes.slice(0, limite).map((l) => ({ id: l.id, nom: borner(l.name, 100), elements: l.itemCount, misAJourLe: l.updatedAt })),
          total: listes.length,
          limiteParSite: MAX_LISTS_PER_SITE,
          chemin: chemins.motsCles(site.id),
        },
        `${Math.min(limite, listes.length)} liste(s) sur ${listes.length}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const listerElementsListeMotsCles = definirOutil({
  nom: "lister_elements_liste_mots_cles",
  libelle: "Lecture des mots-clés d'une liste",
  description:
    "Liste les mots-clés d'une liste enregistrée du site (les plus récents d'abord) : identifiant de l'élément, mot-clé, lieu, langue. " +
    "Sert à retrouver l'identifiant d'un élément avant de le retirer de la liste. Lecture seule, gratuite, sans confirmation.",
  genre: "LECTURE",
  schema: z.object({ siteId: SITE_ID, listId: idSchema("Identifiant de la liste."), limite: LIMITE }),
  executer: async (e, ctx) => {
    const liste = await controlerListe(ctx.prisma, e.siteId, e.listId);
    if (estEchec(liste)) return liste;
    const limite = e.limite ?? 20;
    const lignes = await ctx.prisma.seoKeywordListItem.findMany({
      where: { listId: liste.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limite,
      select: { id: true, keyword: true, locationLabel: true, languageCode: true },
    });
    return reussite(
      {
        liste: { id: liste.id, nom: borner(liste.name, 100) },
        elements: lignes.map((l) => ({ id: l.id, motCle: borner(l.keyword, 100), lieu: l.locationLabel ? borner(l.locationLabel, 60) : null, langue: l.languageCode })),
        total: liste._count.items,
        chemin: chemins.motsCles(e.siteId),
      },
      `${lignes.length} mot(s)-clé(s) sur ${liste._count.items}`,
    );
  },
});

export const supprimerListeMotsCles = definirOutil({
  nom: "supprimer_liste_mots_cles",
  libelle: "Suppression d'une liste de mots-clés",
  description:
    "Supprime une liste de mots-clés enregistrée d'un site, avec tous ses mots-clés (et leurs chiffres figés, notes et étiquettes). " +
    AVERTISSEMENT +
    "Irréversible : les mots-clés suivis du site, eux, ne sont pas touchés. Ne supprime jamais une liste d'un autre site. Écriture gratuite ; refusée sur un site archivé. Utilisez lister_listes_mots_cles pour l'identifiant.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID, listId: idSchema("Identifiant de la liste à supprimer.") }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      // Site archivé ou inconnu : refus AVANT la carte (comme à l'exécution).
      const siteOk = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(siteOk)) return siteOk;
      const liste = await controlerListe(ctx.prisma, e.siteId, e.listId);
      if (estEchec(liste)) return liste;
      const n = liste._count.items;
      return {
        confirmer: true,
        resume: `Supprimer la liste de mots-clés ${cite(liste.name, 80)} et ses ${accord(n, "mot-clé", "mots-clés")} (définitif)`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  resumer: (e) => `Supprimer la liste de mots-clés ${e.listId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const liste = await controlerListe(ctx.prisma, site.id, e.listId);
    if (estEchec(liste)) return liste;
    try {
      const { deleteKeywordList } = await chargerListes();
      await deleteKeywordList(site.id, liste.id);
      return reussite(
        { id: liste.id, motsClesSupprimes: liste._count.items, chemin: chemins.motsCles(site.id) },
        `Liste ${cite(liste.name, 60)} supprimée (${accord(liste._count.items, "mot-clé", "mots-clés")}).`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

/** Élément d'une liste de CE site. */
async function controlerElement(prisma: PrismaClient, siteId: string, listId: string, elementId: string) {
  const liste = await controlerListe(prisma, siteId, listId);
  if (estEchec(liste)) return liste;
  const element = await prisma.seoKeywordListItem.findFirst({
    where: { id: elementId, listId: liste.id },
    select: { id: true, keyword: true, locationLabel: true, languageCode: true },
  });
  if (!element) return echec("INTROUVABLE", "Ce mot-clé n'existe pas dans cette liste.");
  return { liste, element };
}

export const retirerElementListeMotsCles = definirOutil({
  nom: "retirer_element_liste_mots_cles",
  libelle: "Retrait d'un mot-clé d'une liste",
  description:
    "Retire un mot-clé d'une liste de mots-clés enregistrée du site (avec ses chiffres figés, sa note et ses étiquettes). " +
    AVERTISSEMENT +
    "Irréversible : le mot-clé suivi du site, s'il existe, n'est pas touché. Écriture gratuite ; refusée sur un site archivé. " +
    "Utilisez lister_listes_mots_cles puis lister_elements_liste_mots_cles pour les identifiants.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    listId: idSchema("Identifiant de la liste."),
    elementId: idSchema("Identifiant du mot-clé de la liste à retirer."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      // Site archivé ou inconnu : refus AVANT la carte (comme à l'exécution).
      const siteOk = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(siteOk)) return siteOk;
      const lu = await controlerElement(ctx.prisma, e.siteId, e.listId, e.elementId);
      if (estEchec(lu)) return lu;
      const lieu = lu.element.locationLabel ? ` (${borner(lu.element.locationLabel, 40)}, ${lu.element.languageCode})` : ` (${lu.element.languageCode})`;
      return {
        confirmer: true,
        resume: `Retirer le mot-clé ${cite(lu.element.keyword, 80)}${lieu} de la liste ${cite(lu.liste.name, 80)} (définitif)`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  resumer: (e) => `Retirer le mot-clé ${e.elementId} de la liste ${e.listId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const lu = await controlerElement(ctx.prisma, site.id, e.listId, e.elementId);
    if (estEchec(lu)) return lu;
    try {
      const { removeListItem } = await chargerListes();
      await removeListItem(site.id, lu.liste.id, lu.element.id);
      return reussite(
        { id: lu.element.id, listId: lu.liste.id, chemin: chemins.motsCles(site.id) },
        `Mot-clé ${cite(lu.element.keyword, 60)} retiré de la liste ${cite(lu.liste.name, 60)}.`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ══ 2. Invites de visibilité dans les IA ═════════════════════════════════════

async function controlerInvite(prisma: PrismaClient, siteId: string, promptId: string) {
  const invite = await prisma.seoAiPrompt.findFirst({ where: { id: promptId, siteId }, select: { id: true, text: true, active: true } });
  if (!invite) return echec("INTROUVABLE", "Cette invite n'existe pas pour ce site.");
  // Cascade réelle du schéma : `SeoAiVisibilityResult.promptId` est en `onDelete: SetNull` (les réponses gardent le texte de l'invite).
  const reponses = await prisma.seoAiVisibilityResult.count({ where: { promptId: invite.id } });
  return { invite, reponses };
}

export const listerInvitesVisibiliteIa = definirOutil({
  nom: "lister_invites_visibilite_ia",
  libelle: "Lecture des invites de visibilité dans les IA",
  description:
    "Liste les invites (questions posées aux assistants IA) du suivi de visibilité d'un site : identifiant, texte, active ou non, origine. " +
    "Sert à retrouver l'identifiant d'une invite avant de la supprimer. Lecture seule, gratuite, sans confirmation.",
  genre: "LECTURE",
  schema: z.object({ siteId: SITE_ID, limite: LIMITE }),
  executer: async (e) => {
    const limite = e.limite ?? 20;
    try {
      const { listPrompts } = await chargerInvites();
      const invites = await listPrompts(e.siteId);
      return reussite(
        {
          invites: invites.slice(0, limite).map((p) => ({ id: p.id, texte: borner(p.text, 200), active: p.active, origine: p.origin })),
          total: invites.length,
        },
        `${Math.min(limite, invites.length)} invite(s) sur ${invites.length}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const supprimerInviteVisibiliteIa = definirOutil({
  nom: "supprimer_invite_visibilite_ia",
  libelle: "Suppression d'une invite de visibilité dans les IA",
  description:
    "Supprime une invite du suivi de visibilité d'un site dans les IA : elle ne sera plus posée aux prochains relevés. " +
    AVERTISSEMENT +
    "Irréversible ; les réponses déjà obtenues sont conservées avec le texte de l'invite (détachées d'elle). Écriture gratuite ; refusée sur un site archivé. " +
    "Utilisez lister_invites_visibilite_ia pour l'identifiant.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID, promptId: idSchema("Identifiant de l'invite à supprimer.") }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      // Site archivé ou inconnu : refus AVANT la carte (comme à l'exécution).
      const siteOk = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(siteOk)) return siteOk;
      const lu = await controlerInvite(ctx.prisma, e.siteId, e.promptId);
      if (estEchec(lu)) return lu;
      const etat = lu.invite.active ? "active" : "inactive";
      const suite =
        lu.reponses > 0
          ? `${accord(lu.reponses, "réponse déjà relevée est conservée", "réponses déjà relevées sont conservées")}, détachée(s) de l'invite`
          : "aucune réponse relevée";
      return {
        confirmer: true,
        resume: `Supprimer l'invite ${etat} ${cite(lu.invite.text, 120)} du suivi IA (définitif) ; ${suite}`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  resumer: (e) => `Supprimer l'invite ${e.promptId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const lu = await controlerInvite(ctx.prisma, site.id, e.promptId);
    if (estEchec(lu)) return lu;
    try {
      const { deletePrompt } = await chargerInvites();
      await deletePrompt(site.id, lu.invite.id);
      return reussite({ id: lu.invite.id, reponsesConservees: lu.reponses }, `Invite ${cite(lu.invite.text, 60)} supprimée.`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ══ 3. Contrôles d'audit personnalisés ═══════════════════════════════════════

async function controlerControle(prisma: PrismaClient, siteId: string, checkId: string) {
  const controle = await prisma.siteCustomCheck.findFirst({ where: { id: checkId, siteId }, select: { id: true, name: true, severity: true, enabled: true } });
  if (!controle) return echec("INTROUVABLE", "Ce contrôle personnalisé n'existe pas pour ce site.");
  // Problèmes de CE contrôle dans le dernier audit lisible (même choix que la réévaluation lancée par la route).
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  const problemes = audit ? await prisma.auditIssue.count({ where: { auditId: audit.id, checkId: `custom:${controle.id}` } }) : 0;
  return { controle, problemes };
}

export const listerControlesAuditPersonnalises = definirOutil({
  nom: "lister_controles_audit_personnalises",
  libelle: "Lecture des contrôles d'audit personnalisés",
  description:
    "Liste les contrôles d'audit personnalisés d'un site (un filtre de pages enregistré avec un nom et un niveau) : identifiant, nom, niveau, activé ou non. " +
    "Sert à retrouver l'identifiant d'un contrôle avant de le supprimer. Lecture seule, gratuite, sans confirmation.",
  genre: "LECTURE",
  schema: z.object({ siteId: SITE_ID, limite: LIMITE }),
  executer: async (e, ctx) => {
    const site = await chargerSiteLecture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const limite = e.limite ?? 20;
    try {
      const { listCustomChecks, MAX_CUSTOM_CHECKS_PER_SITE } = await chargerControles();
      const controles = await listCustomChecks(site.id);
      return reussite(
        {
          controles: controles.slice(0, limite).map((c) => ({ id: c.id, nom: borner(c.name, 100), niveau: c.severity, active: c.enabled, filtreLisible: c.filter !== null })),
          total: controles.length,
          limiteParSite: MAX_CUSTOM_CHECKS_PER_SITE,
        },
        `${Math.min(limite, controles.length)} contrôle(s) sur ${controles.length}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const supprimerControleAuditPersonnalise = definirOutil({
  nom: "supprimer_controle_audit_personnalise",
  libelle: "Suppression d'un contrôle d'audit personnalisé",
  description:
    "Supprime un contrôle d'audit personnalisé d'un site (son filtre enregistré, son nom et son niveau). " +
    AVERTISSEMENT +
    "Irréversible ; les problèmes d'audit qu'il avait signalés disparaissent au recalcul du dernier audit, lancé automatiquement en tâche de fond (comme à l'écran). " +
    "Écriture gratuite ; refusée sur un site archivé. Utilisez lister_controles_audit_personnalises pour l'identifiant.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID, checkId: idSchema("Identifiant du contrôle personnalisé à supprimer.") }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      // Site archivé ou inconnu : refus AVANT la carte (comme à l'exécution).
      const siteOk = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(siteOk)) return siteOk;
      const lu = await controlerControle(ctx.prisma, e.siteId, e.checkId);
      if (estEchec(lu)) return lu;
      const etat = lu.controle.enabled ? "activé" : "désactivé";
      const suite =
        lu.problemes > 0
          ? `${accord(lu.problemes, "problème du dernier audit lui est lié", "problèmes du dernier audit lui sont liés")} et disparaîtront au recalcul`
          : "aucun problème du dernier audit n'y est lié";
      return {
        confirmer: true,
        resume: `Supprimer le contrôle d'audit ${cite(lu.controle.name, 80)} (${lu.controle.severity}, ${etat}) (définitif) ; ${suite}`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  resumer: (e) => `Supprimer le contrôle d'audit ${e.checkId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const lu = await controlerControle(ctx.prisma, site.id, e.checkId);
    if (estEchec(lu)) return lu;
    try {
      const { deleteCustomCheck } = await chargerControles();
      await deleteCustomCheck(site.id, lu.controle.id);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
    // Comme la route de l'écran : demande de réévaluation du dernier audit (simple marque en base, calcul fait par le worker).
    let recalcul = false;
    try {
      const { requestReevaluation } = await chargerReevaluation();
      recalcul = (await requestReevaluation(site.id)).recalculating;
    } catch (erreur) {
      console.error("[chat/suppressions-divers] réévaluation de l'audit non demandée", erreur instanceof Error ? erreur.message : "erreur");
    }
    return reussite(
      { id: lu.controle.id, problemesLies: lu.problemes, recalcul },
      `Contrôle ${cite(lu.controle.name, 60)} supprimé${recalcul ? " ; audit en cours de recalcul" : ""}.`,
    );
  },
});

// ══ 4. Liste de désaveu (liste locale : rien n'est envoyé à Google) ══════════

async function controlerEntreeDesaveu(prisma: PrismaClient, siteId: string, entryId: string) {
  const entree = await prisma.seoDisavow.findFirst({ where: { id: entryId, siteId }, select: { id: true, type: true, value: true } });
  return entree ?? echec("INTROUVABLE", "Cette entrée de désaveu n'existe pas pour ce site.");
}

export const listerEntreesDesaveu = definirOutil({
  nom: "lister_entrees_desaveu",
  libelle: "Lecture de la liste de désaveu",
  description:
    "Liste les entrées de la liste de désaveu d'un site (domaines ou pages dont on demande de ne plus tenir compte des liens) : identifiant, type (domain ou url), cible, date d'ajout. " +
    "Sert à retrouver l'identifiant d'une entrée avant de la retirer. Lecture seule, gratuite, sans confirmation. La liste est locale : rien n'est envoyé à Google.",
  genre: "LECTURE",
  schema: z.object({ siteId: SITE_ID, limite: LIMITE }),
  executer: async (e, ctx) => {
    const site = await chargerSiteLecture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const limite = e.limite ?? 20;
    try {
      const { createDisavowStore } = await chargerDesaveu();
      const entrees = await createDisavowStore().list(site.id);
      return reussite(
        { entrees: entrees.slice(0, limite).map((x) => ({ id: x.id, type: x.type, cible: borner(x.value, 200), ajouteLe: x.createdAt })), total: entrees.length },
        `${Math.min(limite, entrees.length)} entrée(s) sur ${entrees.length}`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const supprimerEntreeDesaveu = definirOutil({
  nom: "supprimer_entree_desaveu",
  libelle: "Retrait d'une entrée de la liste de désaveu",
  description:
    "Retire un domaine ou une page de la liste de désaveu d'un site. La liste est locale (exportée à la main vers Google) : rien n'est envoyé à Google, et un fichier déjà envoyé n'est pas modifié. " +
    AVERTISSEMENT +
    "L'entrée (et sa note) est perdue ; elle pourra être ajoutée de nouveau à l'écran. Écriture gratuite ; refusée sur un site archivé. Utilisez lister_entrees_desaveu pour l'identifiant.",
  genre: "ECRITURE",
  schema: z.object({ siteId: SITE_ID, entryId: idSchema("Identifiant de l'entrée de désaveu à retirer.") }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      // Site archivé ou inconnu : refus AVANT la carte (comme à l'exécution).
      const siteOk = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(siteOk)) return siteOk;
      const entree = await controlerEntreeDesaveu(ctx.prisma, e.siteId, e.entryId);
      if (estEchec(entree)) return entree;
      const genre = entree.type === "url" ? "la page" : "le domaine";
      return {
        confirmer: true,
        resume: `Retirer ${genre} ${cite(entree.value, 120)} de la liste de désaveu (définitif ; rien n'est envoyé à Google)`,
        coutEstimeUsd: 0,
        siteId: e.siteId,
      };
    },
  },
  resumer: (e) => `Retirer l'entrée de désaveu ${e.entryId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const entree = await controlerEntreeDesaveu(ctx.prisma, site.id, e.entryId);
    if (estEchec(entree)) return entree;
    try {
      const { createDisavowStore } = await chargerDesaveu();
      if (!(await createDisavowStore().remove(site.id, entree.id))) return echec("INTROUVABLE", "Cette entrée de désaveu n'existe plus.");
      return reussite({ id: entree.id }, `Entrée ${cite(entree.value, 60)} retirée de la liste de désaveu.`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_SUPPRESSIONS_DIVERS: readonly OutilChat[] = [
  listerListesMotsCles,
  listerElementsListeMotsCles,
  supprimerListeMotsCles,
  retirerElementListeMotsCles,
  listerInvitesVisibiliteIa,
  supprimerInviteVisibiliteIa,
  listerControlesAuditPersonnalises,
  supprimerControleAuditPersonnalise,
  listerEntreesDesaveu,
  supprimerEntreeDesaveu,
];

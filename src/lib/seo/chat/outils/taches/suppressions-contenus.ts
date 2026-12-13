/**
 * Outils du chat pour supprimer des contenus (lot 4) : projets, documents de rédaction, règles d'alerte, rapports programmés,
 * plus la création d'une règle d'alerte et la liste des rapports programmés (pour retrouver un identifiant).
 *
 * Décision de l'utilisateur : le superviseur peut tout supprimer depuis le chat, MAIS toujours après confirmation à l'écran
 * (politique `SELON_ENTREES` : le décideur LIT l'objet, refuse AVANT la carte quand il est introuvable ou hors périmètre, et écrit
 * un résumé chiffré de ce qui sera perdu ; coût estimé 0). Rien n'est supprimé avant la réponse de l'utilisateur. L'exécution
 * revérifie l'existence (objet supprimé entre-temps, rejeu) et ne lève jamais pour un refus métier.
 *
 * Écritures par les services qu'appellent les routes de l'écran : `deleteProject` (`src/lib/projects.ts`), `deleteDocument`
 * (`src/lib/seo/writing/documents.ts`), `createAlertRule` / `deleteAlertRule` (`src/lib/seo/alerts/rules-admin.ts`) et
 * `deleteReport` (`src/lib/seo/reports/service.ts`). Jamais d'écriture Prisma directe.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  ALERT_RULE_CONDITIONS,
  ALERT_RULE_DEVICES,
  ALERT_RULE_TARGETS,
  MAX_ALERT_RULES_PER_SITE,
  describeAlertRule,
  type AlertRuleCondition,
  type AlertRuleDevice,
} from "@/lib/seo/alerts/types";
import { parseRecipients } from "@/lib/seo/reports/dto";
import { CHAT_LIMITS } from "../../types";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilChat, type ResultatEchec } from "../contrat";
import { borner, chargerSiteEcriture, chemins, cite, controlerProjetDuSite, echecDepuisErreur, estEchec } from "./commun";

// Services qui ouvrent la base : chargés à la demande (import dynamique), jamais à l'import du module.
// `alerts/types` et `reports/dto` (importés plus haut) sont purs : aucun accès à la base.
const chargerProjets = () => import("@/lib/projects");
const chargerReglesAlerte = () => import("@/lib/seo/alerts/rules-admin");
const chargerRapports = () => import("@/lib/seo/reports/service");
const chargerDocuments = () => import("@/lib/seo/writing/documents");

const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation).");

/** Résumé de carte : essentiel d'abord ; au-delà de la limite du serveur, coupé proprement (la fin est sacrifiée). */
function resumeCarte(texte: string): string {
  return borner(texte, CHAT_LIMITS.toolSummaryMaxChars);
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

// ── 1. Supprimer un projet ────────────────────────────────────

interface ProjetLu {
  readonly id: string;
  readonly name: string;
  readonly cartes: number;
  readonly depots: readonly string[];
  readonly runs: number;
  readonly runsActifs: number;
  readonly sessions: number;
  /** Identifiant (`Site.id`) du premier site relié, pour la carte ; null si aucun dépôt n'est relié à un site connu. */
  readonly siteIdCarte: string | null;
  readonly depotsAutopilote: readonly string[];
}

/** Lecture seule : projet, comptes de ce que la suppression emporte, contrôle de périmètre et des runs en cours. */
async function lireProjet(prisma: PrismaClient, projetId: string, siteConversation: string | null): Promise<ProjetLu | ResultatEchec> {
  const projet = await prisma.project.findUnique({
    where: { id: projetId },
    select: {
      id: true,
      name: true,
      repos: { select: { fullName: true, siteId: true }, orderBy: { fullName: "asc" } },
      _count: { select: { milestones: true, runs: true, sessions: true } },
    },
  });
  if (!projet) return echec("INTROUVABLE", "Ce projet n'existe pas.");

  // Conversation de site : le projet doit avoir un dépôt relié à CE site et aucun relié ailleurs (rien ne change en conversation générale).
  const refus = await controlerProjetDuSite(prisma, projet.id, siteConversation);
  if (refus) return refus;
  const clesDepots = [...new Set(projet.repos.map((r) => r.siteId).filter((x): x is string => x !== null))];
  const runsActifs = await prisma.claudeRun.count({ where: { projectId: projet.id, status: { in: ["QUEUED", "RUNNING"] } } });
  if (runsActifs > 0) {
    return echec("INDISPONIBLE", `Ce projet a ${pluriel(runsActifs, "run Claude en attente ou en cours", "runs Claude en attente ou en cours")} : arrêtez-les d'abord (arreter_run_claude), puis redemandez la suppression.`);
  }

  // Dépôts d'un site de l'autopilote : SeoAutopilot.siteId = clé de site du dépôt (identifiant Umami).
  const sitesRelies = clesDepots.length > 0 ? await prisma.site.findMany({ where: { OR: [{ umamiWebsiteId: { in: clesDepots } }, { id: { in: clesDepots } }] }, select: { id: true, umamiWebsiteId: true } }) : [];
  const premierSite = clesDepots.map((c) => sitesRelies.find((s) => s.umamiWebsiteId === c) ?? sitesRelies.find((s) => s.id === c)).find((s) => s !== undefined);
  const autopilotes = clesDepots.length > 0 ? await prisma.seoAutopilot.findMany({ where: { siteId: { in: clesDepots } }, select: { siteId: true } }) : [];
  const clesAutopilote = new Set(autopilotes.map((a) => a.siteId));
  return {
    id: projet.id,
    name: projet.name,
    cartes: projet._count.milestones,
    depots: projet.repos.map((r) => r.fullName),
    runs: projet._count.runs,
    runsActifs,
    sessions: projet._count.sessions,
    siteIdCarte: premierSite?.id ?? null,
    depotsAutopilote: projet.repos.filter((r) => r.siteId !== null && clesAutopilote.has(r.siteId)).map((r) => r.fullName),
  };
}

export const supprimerProjet = definirOutil({
  nom: "supprimer_projet",
  libelle: "Suppression d'un projet",
  description:
    "Supprime DÉFINITIVEMENT un projet du tableau de bord (irréversible). Une confirmation est demandée à l'utilisateur sur une carte : rien n'est supprimé avant sa réponse, " +
    "et le résumé (écrit par le serveur) chiffre ce qui sera perdu : toutes les cartes Kanban du projet, ses dépôts reliés (le suivi seulement : les dépôts GitHub ne sont pas touchés) " +
    "et tous ses runs Claude avec leurs événements. Les sessions Claude liées sont conservées, simplement détachées du projet. " +
    "Refusé si un run du projet est en attente ou en cours (arrêtez-le d'abord avec arreter_run_claude), si le projet est inconnu, ou, dans une conversation rattachée à un site, si le projet n'a aucun dépôt relié au site de la conversation ou a un dépôt relié à un autre site. " +
    "Identifiant du projet : lister_cartes_kanban sans projetId liste tous les projets. " +
    "Alternative réversible à proposer d'abord : le passer en pause ou terminé depuis l'écran des projets plutôt que le supprimer. Renvoie l'identifiant supprimé.",
  genre: "ECRITURE",
  schema: z.object({
    projetId: z.string().min(1).max(64).describe("Identifiant du projet à supprimer (voir lister_cartes_kanban sans projetId, qui liste tous les projets)."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Ne fait que LIRE : projet et comptes pour écrire le résumé de la carte.
    decider: async (e, ctx) => {
      const p = await lireProjet(ctx.prisma, e.projetId, ctx.siteId);
      if (estEchec(p)) return p;
      const reliesAuto = p.depotsAutopilote.length > 0 ? ` Dépôt d'un site de l'autopilote : ${borner(p.depotsAutopilote.join(", "), 60)}.` : "";
      const resume =
        `Supprimer définitivement le projet ${cite(p.name, 60)} : ${pluriel(p.cartes, "carte", "cartes")}, ${pluriel(p.depots.length, "dépôt relié", "dépôts reliés")}, ` +
        `${pluriel(p.runs, "run Claude", "runs Claude")} perdus ; ${pluriel(p.sessions, "session conservée", "sessions conservées")}, détachée${p.sessions > 1 ? "s" : ""}.${reliesAuto}`;
      return { confirmer: true, resume: resumeCarte(resume), coutEstimeUsd: 0, siteId: p.siteIdCarte };
    },
  },
  resumer: (e) => `Supprimer le projet ${e.projetId}`,
  executer: async (e, ctx) => {
    const p = await lireProjet(ctx.prisma, e.projetId, ctx.siteId);
    if (estEchec(p)) return p;
    try {
      const { deleteProject } = await chargerProjets();
      await deleteProject(p.id);
      return reussite(
        { id: p.id, cartesSupprimees: p.cartes, depotsDelies: p.depots.length, runsSupprimes: p.runs, sessionsDetachees: p.sessions, chemin: "/projects" },
        `Projet supprimé (${pluriel(p.cartes, "carte", "cartes")}, ${pluriel(p.runs, "run", "runs")}).`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. Supprimer un document de rédaction ─────────────────────

const STATUTS_DOCUMENT: Readonly<Record<string, string>> = {
  GENERATING: "en génération",
  DRAFT: "brouillon",
  IN_REVIEW: "en relecture",
  VALIDATED: "validé",
};

interface DocumentLu {
  readonly id: string;
  readonly title: string;
  readonly keyword: string;
  readonly status: string;
  readonly versions: number;
  readonly wpPostId: number | null;
}

async function lireDocument(prisma: PrismaClient, siteId: string, docId: string): Promise<DocumentLu | ResultatEchec> {
  const doc = await prisma.seoWritingDocument.findFirst({
    where: { id: docId, siteId },
    select: { id: true, title: true, keyword: true, status: true, wpPostId: true, _count: { select: { versions: true } } },
  });
  if (!doc) return echec("INTROUVABLE", "Ce document n'existe pas pour ce site.");
  return { id: doc.id, title: doc.title, keyword: doc.keyword, status: doc.status, versions: doc._count.versions, wpPostId: doc.wpPostId };
}

export const supprimerDocumentRedaction = definirOutil({
  nom: "supprimer_document_redaction",
  libelle: "Suppression d'un document de rédaction",
  description:
    "Supprime DÉFINITIVEMENT un document de l'atelier de rédaction d'un site (irréversible) : son texte, toutes ses versions et ses relevés d'originalité. " +
    "Une confirmation est demandée à l'utilisateur sur une carte : rien n'est supprimé avant sa réponse ; le résumé (écrit par le serveur) indique titre, mot-clé, statut et nombre de versions. " +
    "Si le texte a déjà été envoyé à WordPress, l'article reste en place là-bas : il n'est pas supprimé par cet outil. " +
    "Refusé si le document est inconnu ou d'un autre site. Alternative réversible à proposer d'abord : le laisser en brouillon, ou en garder une copie. Renvoie l'identifiant supprimé.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    documentId: z.string().min(1).max(64).describe("Identifiant du document à supprimer (voir lister_documents_redaction)."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      // Même règle que l'exécution : site inconnu (INTROUVABLE) ou archivé (INDISPONIBLE) refusés avant la carte.
      const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
      if (estEchec(site)) return site;
      const d = await lireDocument(ctx.prisma, e.siteId, e.documentId);
      if (estEchec(d)) return d;
      const wp = d.wpPostId !== null ? ` Déjà envoyé à WordPress (article n° ${d.wpPostId}) : l'article n'est pas supprimé là-bas.` : "";
      const resume =
        `Supprimer définitivement le document ${cite(d.title || d.keyword, 70)} (mot-clé ${cite(d.keyword, 40)}, ${STATUTS_DOCUMENT[d.status] ?? "statut inconnu"}) ` +
        `et ${pluriel(d.versions, "version", "versions")}.${wp}`;
      return { confirmer: true, resume: resumeCarte(resume), coutEstimeUsd: 0, siteId: e.siteId };
    },
  },
  resumer: (e) => `Supprimer le document ${e.documentId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const site = await chargerSiteEcriture(ctx.prisma, e.siteId);
    if (estEchec(site)) return site;
    const d = await lireDocument(ctx.prisma, site.id, e.documentId);
    if (estEchec(d)) return d;
    try {
      const { deleteDocument } = await chargerDocuments();
      await deleteDocument(site.id, d.id);
      return reussite(
        { id: d.id, versionsSupprimees: d.versions, articleWordPressConserve: d.wpPostId !== null, chemin: chemins.redaction(site.id) },
        "Document supprimé.",
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. Créer une règle d'alerte ───────────────────────────────

export const creerRegleAlerte = definirOutil({
  nom: "creer_regle_alerte",
  libelle: "Création d'une règle d'alerte",
  description:
    `Crée une règle d'alerte de positions personnalisée pour un site (${MAX_ALERT_RULES_PER_SITE} règles au plus par site). Cible « keyword » : un mot-clé du site (motCleId obligatoire, etiquette null) ; ` +
    "cible « tag » : les mots-clés d'une étiquette (etiquette obligatoire, motCleId null). Conditions : drop (perd N places ou plus), gain (gagne N places ou plus), enter_top (entre dans le top N), leave_top (sort du top N) ; " +
    "seuil de 1 à 100. appareil : desktop, mobile ou null (les deux). actif : true pour qu'elle serve tout de suite. Écriture gratuite et réversible (supprimer_regle_alerte), sans confirmation. " +
    "Refusée si la limite est atteinte ou si le mot-clé n'est pas celui du site. Renvoie la règle créée.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    nom: z.string().min(1).max(80).describe("Nom de la règle (80 caractères au plus)."),
    cible: z.enum(ALERT_RULE_TARGETS).describe("keyword : un mot-clé précis ; tag : tous les mots-clés d'une étiquette."),
    motCleId: z.string().min(1).max(64).nullable().describe("Identifiant du mot-clé du site (cible keyword). null pour la cible tag."),
    etiquette: z.string().min(1).max(40).nullable().describe("Étiquette visée (cible tag). null pour la cible keyword."),
    condition: z.enum(ALERT_RULE_CONDITIONS).describe("drop, gain, enter_top ou leave_top."),
    seuil: z.number().int().min(1).max(100).describe("Nombre de places (drop, gain) ou taille du top (enter_top, leave_top), de 1 à 100."),
    appareil: z.enum(ALERT_RULE_DEVICES).nullable().describe("desktop, mobile, ou null pour les deux appareils."),
    actif: z.boolean().describe("true : la règle est active dès sa création."),
  }),
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Créer la règle d'alerte « ${borner(e.nom, 60)} » sur le site ${e.siteId}`,
  executer: async (e) => {
    try {
      const { createAlertRule } = await chargerReglesAlerte();
      const regle = await createAlertRule(e.siteId, {
        name: e.nom,
        target: e.cible,
        keywordId: e.motCleId,
        tag: e.etiquette,
        condition: e.condition,
        threshold: e.seuil,
        device: e.appareil,
        enabled: e.actif,
      });
      return reussite(
        { regle: { id: regle.id, nom: regle.name, cible: regle.target, motCleId: regle.keywordId, etiquette: regle.tag, condition: regle.condition, seuil: regle.threshold, appareil: regle.device, actif: regle.enabled }, chemin: chemins.alertes(e.siteId) },
        `Règle créée : ${describeAlertRule({ condition: regle.condition as AlertRuleCondition, threshold: regle.threshold, device: regle.device as AlertRuleDevice | null })}.`,
      );
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. Supprimer une règle d'alerte ───────────────────────────

interface RegleLue {
  readonly id: string;
  readonly name: string;
  readonly phrase: string;
  readonly alertes: number;
}

async function lireRegle(prisma: PrismaClient, siteId: string, regleId: string): Promise<RegleLue | ResultatEchec> {
  const r = await prisma.seoAlertRule.findFirst({ where: { id: regleId, siteId }, select: { id: true, name: true, condition: true, threshold: true, device: true, _count: { select: { alerts: true } } } });
  if (!r) return echec("INTROUVABLE", "Cette règle n'existe pas pour ce site.");
  const condition = (ALERT_RULE_CONDITIONS as readonly string[]).includes(r.condition) ? (r.condition as AlertRuleCondition) : "drop";
  const appareil = (ALERT_RULE_DEVICES as readonly string[]).includes(r.device ?? "") ? (r.device as AlertRuleDevice) : null;
  return { id: r.id, name: r.name, phrase: describeAlertRule({ condition, threshold: r.threshold, device: appareil }), alertes: r._count.alerts };
}

export const supprimerRegleAlerte = definirOutil({
  nom: "supprimer_regle_alerte",
  libelle: "Suppression d'une règle d'alerte",
  description:
    "Supprime une règle d'alerte personnalisée d'un site (irréversible : il faudra la recréer). Une confirmation est demandée à l'utilisateur sur une carte : rien n'est supprimé avant sa réponse ; " +
    "le résumé (écrit par le serveur) donne le nom de la règle et le nombre d'alertes déjà créées par elle, qui sont conservées (seule la règle disparaît). " +
    "Refusé si la règle est inconnue ou d'un autre site. Alternative réversible à proposer d'abord : désactiver la règle (modifier_regle_alerte) plutôt que la supprimer. Renvoie l'identifiant supprimé.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    regleId: z.string().min(1).max(64).describe("Identifiant de la règle à supprimer (voir lister_alertes_seo, quoi = regles)."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const r = await lireRegle(ctx.prisma, e.siteId, e.regleId);
      if (estEchec(r)) return r;
      const resume = `Supprimer la règle d'alerte ${cite(r.name, 70)} (${r.phrase}). ${pluriel(r.alertes, "alerte déjà créée par elle est conservée", "alertes déjà créées par elle sont conservées")}.`;
      return { confirmer: true, resume: resumeCarte(resume), coutEstimeUsd: 0, siteId: e.siteId };
    },
  },
  resumer: (e) => `Supprimer la règle d'alerte ${e.regleId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const r = await lireRegle(ctx.prisma, e.siteId, e.regleId);
    if (estEchec(r)) return r;
    try {
      const { deleteAlertRule } = await chargerReglesAlerte();
      await deleteAlertRule(e.siteId, r.id);
      return reussite({ id: r.id, alertesConservees: r.alertes, chemin: chemins.alertes(e.siteId) }, "Règle d'alerte supprimée ; ses alertes sont conservées.");
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 5. Rapports programmés ────────────────────────────────────

const FREQUENCES: Readonly<Record<string, string>> = { none: "à la demande", daily: "quotidien", weekly: "hebdomadaire", monthly: "mensuel" };

interface RapportLu {
  readonly id: string;
  readonly name: string;
  readonly frequence: string;
  readonly executions: number;
  readonly pdf: number;
  readonly destinataires: number;
}

async function lireRapport(prisma: PrismaClient, siteId: string, rapportId: string): Promise<RapportLu | ResultatEchec> {
  const r = await prisma.seoReport.findFirst({ where: { id: rapportId, siteId }, select: { id: true, name: true, schedule: true, recipients: true } });
  if (!r) return echec("INTROUVABLE", "Ce rapport programmé n'existe pas pour ce site.");
  const [executions, pdf] = await Promise.all([
    prisma.seoReportRun.count({ where: { reportId: r.id } }),
    prisma.seoReportRun.count({ where: { reportId: r.id, pdfPath: { not: null } } }),
  ]);
  return { id: r.id, name: r.name, frequence: FREQUENCES[r.schedule] ?? r.schedule, executions, pdf, destinataires: parseRecipients(r.recipients).length };
}

export const supprimerRapportProgramme = definirOutil({
  nom: "supprimer_rapport_programme",
  libelle: "Suppression d'un rapport programmé",
  description:
    "Supprime DÉFINITIVEMENT un rapport SEO programmé d'un site (irréversible) : sa configuration, tous les rapports déjà produits (exécutions passées) et leurs fichiers PDF. " +
    "Une confirmation est demandée à l'utilisateur sur une carte : rien n'est supprimé avant sa réponse ; le résumé (écrit par le serveur) donne le nom, la fréquence, le nombre d'exécutions perdues et le nombre de destinataires (jamais leurs adresses). " +
    "Les e-mails déjà envoyés restent chez leurs destinataires. Refusé si le rapport est inconnu ou d'un autre site (identifiant : lister_rapports_programmes). " +
    "Alternative réversible à proposer d'abord : passer sa fréquence à « à la demande » pour arrêter les envois sans rien perdre. Renvoie l'identifiant supprimé.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    rapportId: z.string().min(1).max(64).describe("Identifiant du rapport programmé à supprimer (voir lister_rapports_programmes)."),
  }),
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx) => {
      const r = await lireRapport(ctx.prisma, e.siteId, e.rapportId);
      if (estEchec(r)) return r;
      const resume =
        `Supprimer définitivement le rapport programmé ${cite(r.name, 70)} (${r.frequence}) : ${pluriel(r.executions, "rapport produit", "rapports produits")} ` +
        `(dont ${pluriel(r.pdf, "PDF", "PDF")}) perdus ; ${pluriel(r.destinataires, "destinataire", "destinataires")} configuré${r.destinataires > 1 ? "s" : ""}.`;
      return { confirmer: true, resume: resumeCarte(resume), coutEstimeUsd: 0, siteId: e.siteId };
    },
  },
  resumer: (e) => `Supprimer le rapport programmé ${e.rapportId} du site ${e.siteId}`,
  executer: async (e, ctx) => {
    const r = await lireRapport(ctx.prisma, e.siteId, e.rapportId);
    if (estEchec(r)) return r;
    try {
      const { deleteReport } = await chargerRapports();
      await deleteReport(e.siteId, r.id);
      return reussite({ id: r.id, executionsSupprimees: r.executions, chemin: `/seo/${e.siteId}/rapports` }, `Rapport programmé supprimé (${pluriel(r.executions, "exécution", "exécutions")}).`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const listerRapportsProgrammes = definirOutil({
  nom: "lister_rapports_programmes",
  libelle: "Lecture des rapports programmés",
  description:
    "Liste les rapports SEO programmés d'un site (les plus récents d'abord) : identifiant, nom, fréquence, nombre de destinataires (jamais leurs adresses) et dernier rapport produit (période, statut, date d'envoi). " +
    "Sert à retrouver l'identifiant avant supprimer_rapport_programme. Lecture seule, sans confirmation. limite : 1 à 50, null = 20.",
  genre: "LECTURE",
  schema: z.object({
    siteId: SITE_ID,
    limite: z.number().int().min(1).max(50).nullable().describe("Nombre maximal de rapports (1 à 50). null = 20."),
  }),
  executer: async (e, ctx) => {
    const site = await ctx.prisma.site.findUnique({ where: { id: e.siteId }, select: { id: true } });
    if (!site) return echec("INTROUVABLE", "Ce site n'existe pas.");
    try {
      const { listReports } = await chargerRapports();
      const lignes = await listReports(site.id);
      const retenues = lignes.slice(0, e.limite ?? 20);
      const rapports = retenues.map(({ report, lastRun }) => ({
        id: report.id,
        nom: report.name,
        frequence: report.schedule,
        destinataires: report.recipients.length,
        dernierRapport: lastRun ? { periode: `${lastRun.periodStart} → ${lastRun.periodEnd}`, statut: lastRun.status, envoyeLe: lastRun.sentAt } : null,
      }));
      return reussite({ rapports, total: lignes.length }, `${pluriel(rapports.length, "rapport programmé", "rapports programmés")} sur ${lignes.length}.`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_SUPPRESSIONS_CONTENUS: readonly OutilChat[] = [
  supprimerProjet,
  supprimerDocumentRedaction,
  creerRegleAlerte,
  supprimerRegleAlerte,
  supprimerRapportProgramme,
  listerRapportsProgrammes,
];

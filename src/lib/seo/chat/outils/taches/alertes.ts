/**
 * Outils du chat pour les alertes SEO d'un site (lot 4) : réglages, règles personnalisées, statut d'une alerte, lecture.
 *
 * Écritures par les services de `src/lib/seo/alerts/` (ceux qu'appellent les routes `/api/seo/[siteId]/alertes/…`), jamais en
 * direct. Comme ces routes, aucune règle « site archivé » n'est ajoutée : les services d'alertes ne la connaissent pas.
 * Volontairement HORS CHAT : e-mail des alertes (`emailEnabled`, `emailTo`). Création et suppression de règles : voir `suppressions-contenus.ts`.
 */
import { z } from "zod";
import { ALERT_STATUSES, ALERT_STATUS_LABELS, type AlertStatus } from "@/lib/seo/alerts/types";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilChat } from "../contrat";
import { chemins, echecDepuisErreur } from "./commun";

// Services d'alertes chargés à la demande : importer ce module n'ouvre aucune base.
const chargerReglesAdmin = () => import("@/lib/seo/alerts/rules-admin");
const chargerRequetes = () => import("@/lib/seo/alerts/queries");
const chargerReglagesSite = () => import("@/lib/seo/alerts/site-settings");

const SITE_ID = z.string().min(1).max(64).describe("Identifiant du site visé (celui de la conversation).");

// ── 1. Réglages d'alertes du site ─────────────────────────────

const BOOLEENS = [
  ["enabled", "Interrupteur général des alertes du site."],
  ["pageError", "Alerte « page importante en erreur »."],
  ["positionDrop", "Alerte « chute de position »."],
  ["leaveTop10", "Alerte « sortie du top 10 »."],
  ["newKeywords", "Alerte « nouveaux mots-clés »."],
  ["trafficDrop", "Alerte « baisse du trafic »."],
  ["newBlockingIssue", "Alerte « nouveau problème bloquant »."],
  ["competitorAhead", "Alerte « concurrent passé devant »."],
  ["weeklyDigest", "Récapitulatif hebdomadaire."],
  ["taskReminders", "Rappels d'échéances du plan d'actions."],
  ["cannibalisation", "Alerte « cannibalisation possible » (la page classée n'est plus la page cible d'un mot-clé et la position se dégrade ; hypothèse à vérifier)."],
] as const;

const schemaReglages = z.object({
  siteId: SITE_ID,
  enabled: z.boolean().nullable().describe(`${BOOLEENS[0][1]} null = ne pas modifier.`),
  pageError: z.boolean().nullable().describe(`${BOOLEENS[1][1]} null = ne pas modifier.`),
  positionDrop: z.boolean().nullable().describe(`${BOOLEENS[2][1]} null = ne pas modifier.`),
  leaveTop10: z.boolean().nullable().describe(`${BOOLEENS[3][1]} null = ne pas modifier.`),
  newKeywords: z.boolean().nullable().describe(`${BOOLEENS[4][1]} null = ne pas modifier.`),
  trafficDrop: z.boolean().nullable().describe(`${BOOLEENS[5][1]} null = ne pas modifier.`),
  newBlockingIssue: z.boolean().nullable().describe(`${BOOLEENS[6][1]} null = ne pas modifier.`),
  competitorAhead: z.boolean().nullable().describe(`${BOOLEENS[7][1]} null = ne pas modifier.`),
  weeklyDigest: z.boolean().nullable().describe(`${BOOLEENS[8][1]} null = ne pas modifier.`),
  taskReminders: z.boolean().nullable().describe(`${BOOLEENS[9][1]} null = ne pas modifier.`),
  cannibalisation: z.boolean().nullable().describe(`${BOOLEENS[10][1]} null = ne pas modifier.`),
  positionDropPlaces: z.number().int().min(1).max(100).nullable().describe("Seuil de chute de position, en places (1 à 100). null = ne pas modifier."),
  cannibalisationPlaces: z
    .number()
    .int()
    .min(1)
    .max(100)
    .nullable()
    .describe("Seuil de l'alerte de cannibalisation, en places perdues (1 à 100, défaut 10) : l'alerte exige une perte STRICTEMENT supérieure, sur deux relevés hebdomadaires de suite après le changement de page. null = ne pas modifier."),
  trafficDropPct: z.number().int().min(1).max(100).nullable().describe("Seuil de baisse du trafic, en pourcentage (1 à 100). null = ne pas modifier."),
  trafficMinClicks: z.number().int().min(0).max(1_000_000).nullable().describe("Clics minimum pour qu'une baisse de trafic compte (0 à 1 000 000). null = ne pas modifier."),
  newKeywordMinImpressions: z.number().int().min(0).max(1_000_000).nullable().describe("Impressions minimum pour signaler un nouveau mot-clé (0 à 1 000 000). null = ne pas modifier."),
  priorityTag: z.string().max(40).nullable().describe("Étiquette des mots-clés prioritaires (40 caractères au plus). null = ne pas modifier."),
});

const CHAMPS_REGLAGES = [
  ...BOOLEENS.map(([c]) => c),
  "positionDropPlaces",
  "cannibalisationPlaces",
  "trafficDropPct",
  "trafficMinClicks",
  "newKeywordMinImpressions",
  "priorityTag",
] as const;

export const reglerAlertesSite = definirOutil({
  nom: "regler_alertes_site",
  groupe: "alertes-rapports",
  libelle: "Réglage des alertes d'un site",
  description:
    "Modifie les réglages d'alertes d'un site : interrupteur général, types d'alertes à recevoir (erreur de page, chute de position, sortie du top 10, nouveaux mots-clés, " +
    "baisse du trafic, problème bloquant, concurrent devant, cannibalisation possible, récapitulatif, rappels d'échéances) et seuils (places perdues, places perdues pour la cannibalisation, % de baisse du trafic, clics minimum, impressions minimum, étiquette prioritaire). " +
    "Mettez null pour tout champ à ne PAS modifier ; au moins un champ doit être renseigné. Les réglages actuels se lisent avec lire_alertes_seo (champ reglages). Écriture gratuite et réversible, exécutée sans confirmation. " +
    "Ne touche jamais à l'envoi par e-mail. Renvoie les réglages complets après modification.",
  genre: "ECRITURE",
  schema: schemaReglages,
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Régler les alertes du site ${e.siteId}`,
  executer: async (e) => {
    const patch: Record<string, boolean | number | string> = {};
    for (const champ of CHAMPS_REGLAGES) {
      const v = e[champ];
      if (v !== null) patch[champ] = v;
    }
    if (Object.keys(patch).length === 0) return echec("ENTREES_INVALIDES", "Aucun réglage à modifier : renseignez au moins un champ.");
    try {
      const reglages = await (await chargerReglagesSite()).updateSiteAlertSettings(e.siteId, patch);
      const modifies = Object.keys(patch).length;
      return reussite({ reglages, chemin: chemins.alertes(e.siteId) }, `Réglages d'alertes enregistrés (${modifies} champ${modifies > 1 ? "s" : ""}).`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 2. Règle personnalisée ────────────────────────────────────

export const modifierRegleAlerte = definirOutil({
  nom: "modifier_regle_alerte",
  groupe: "alertes-rapports",
  libelle: "Modification d'une règle d'alerte",
  description:
    "Modifie une règle personnalisée d'alerte de positions d'un site : l'activer ou la couper (enabled), changer son seuil (1 à 100) ou son nom (80 caractères au plus). " +
    "null = ne pas modifier ; au moins un champ doit être renseigné. L'identifiant vient de lire_alertes_seo (champ regles, avec siteId d'un seul site). " +
    "Écriture gratuite et réversible, sans confirmation. Création : creer_regle_alerte ; suppression avec confirmation : supprimer_regle_alerte (groupe suppressions, via charger_outils). Renvoie la règle modifiée.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    regleId: z.string().min(1).max(64).describe("Identifiant de la règle d'alerte (de lire_alertes_seo, champ regles)."),
    enabled: z.boolean().nullable().describe("true = règle active, false = règle coupée. null = ne pas modifier."),
    threshold: z.number().int().min(1).max(100).nullable().describe("Nouveau seuil (places ou taille du top), de 1 à 100. null = ne pas modifier."),
    nom: z.string().min(1).max(80).nullable().describe("Nouveau nom de la règle (80 caractères au plus). null = ne pas modifier."),
  }),
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Modifier la règle d'alerte ${e.regleId} du site ${e.siteId}`,
  executer: async (e) => {
    const patch: { enabled?: boolean; threshold?: number; name?: string } = {};
    if (e.enabled !== null) patch.enabled = e.enabled;
    if (e.threshold !== null) patch.threshold = e.threshold;
    if (e.nom !== null) patch.name = e.nom;
    if (Object.keys(patch).length === 0) return echec("ENTREES_INVALIDES", "Aucune modification : renseignez au moins un champ (enabled, threshold ou nom).");
    try {
      const regle = await (await chargerReglesAdmin()).updateAlertRule(e.siteId, e.regleId, patch);
      return reussite({ regle, chemin: chemins.alertes(e.siteId) }, `Règle d'alerte modifiée (${regle.enabled ? "active" : "coupée"}).`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 3. Statut d'une alerte ────────────────────────────────────

export const marquerAlerteTraitee = definirOutil({
  nom: "marquer_alerte_traitee",
  groupe: "alertes-rapports",
  libelle: "Changement de statut d'une alerte",
  description:
    "Change le statut d'une alerte SEO d'un site : OPEN (ouverte), SEEN (vue) ou RESOLVED (résolue). Réversible : une alerte résolue peut être rouverte avec OPEN. " +
    "L'identifiant vient de lire_alertes_seo (champ id d'une alerte). Écriture gratuite, sans confirmation. Renvoie l'alerte mise à jour.",
  genre: "ECRITURE",
  schema: z.object({
    siteId: SITE_ID,
    alerteId: z.string().min(1).max(64).describe("Identifiant de l'alerte (de lire_alertes_seo, champ id d'une alerte)."),
    statut: z.enum(ALERT_STATUSES).describe("Nouveau statut : OPEN, SEEN ou RESOLVED."),
  }),
  confirmation: CONFIRMATION_JAMAIS,
  resumer: (e) => `Passer l'alerte ${e.alerteId} du site ${e.siteId} au statut ${ALERT_STATUS_LABELS[e.statut]}`,
  executer: async (e) => {
    try {
      const alerte = await (await chargerRequetes()).setAlertStatus(e.siteId, e.alerteId, e.statut);
      return reussite({ alerte: resumerAlerte(alerte), chemin: chemins.alertes(e.siteId) }, `Alerte passée au statut « ${ALERT_STATUS_LABELS[alerte.status as AlertStatus]} ».`);
    } catch (erreur) {
      return echecDepuisErreur(erreur);
    }
  },
});

// ── 4. Aides ──────────────────────────────────────────────────

/** Alerte compacte : titre et sujet sont des textes tiers, donc rendus uniquement dans `donnees`. */
function resumerAlerte(a: { id: string; kind: string; subject: string; title: string; severity: string; status: string; firstSeenAt: string; lastSeenAt: string; resolvedAt: string | null; ruleId: string | null }) {
  return {
    id: a.id,
    type: a.kind,
    sujet: a.subject.slice(0, 200),
    titre: a.title.slice(0, 200),
    gravite: a.severity,
    statut: a.status,
    premiereConstatation: a.firstSeenAt,
    derniereConstatation: a.lastSeenAt,
    resolueLe: a.resolvedAt,
    regleId: a.ruleId,
  };
}

export const OUTILS_ALERTES: readonly OutilChat[] = [reglerAlertesSite, modifierRegleAlerte, marquerAlerteTraitee];

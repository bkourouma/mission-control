/**
 * Logique pure de l'écran Backlinks : devis effectif, état du panneau de relevé, choix des messages, formats.
 * Aucun accès réseau ni React : testable seul.
 */
import { BACKLINKS_ERROR_CODES, type SurveyQuote } from "@/lib/seo/backlinks/types";
import { formatUsd } from "@/lib/seo/backlinks/cost";

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Devis « coût plein » : toutes les lignes sont comptées comme à payer (case « Forcer l'actualisation »). */
export function fullCostQuote(quote: SurveyQuote): SurveyQuote {
  const lines = quote.lines.map((l) => ({ ...l, cached: false }));
  const payableUsd = round4(lines.reduce((sum, l) => sum + l.estimateUsd, 0));
  return {
    ...quote,
    lines,
    payableUsd,
    exceedsCap: payableUsd > round4(quote.remainingUsd),
    allCached: false,
  };
}

/** Devis réellement affiché et confirmé : plein si on force l'actualisation, sinon celui du serveur. */
export function effectiveQuote(quote: SurveyQuote, actualiser: boolean): SurveyQuote {
  return actualiser ? fullCostQuote(quote) : quote;
}

export interface PanelInput {
  quote: SurveyQuote;
  actualiser: boolean;
  configured: boolean;
  /** Pause des dépenses (plafond mensuel atteint). */
  paused: boolean;
  launching: boolean;
}

export type BlockReason = "not_configured" | "cap" | "launching";

export interface PanelState {
  quote: SurveyQuote;
  /** Montant envoyé comme `maxCostUsd` (celui que l'utilisateur voit). */
  maxCostUsd: number;
  /** Rien à payer : tout vient du cache. */
  free: boolean;
  disabled: boolean;
  reason: BlockReason | null;
  buttonLabel: string;
  /** Message d'explication sous le total / le bouton. */
  note: string;
}

export function panelState(input: PanelInput): PanelState {
  const quote = effectiveQuote(input.quote, input.actualiser);
  const free = quote.allCached || quote.payableUsd <= 0;
  const exceeds = quote.exceedsCap || (input.paused && !free);
  let reason: BlockReason | null = null;
  if (input.launching) reason = "launching";
  else if (!input.configured) reason = "not_configured";
  else if (exceeds) reason = "cap";

  const buttonLabel = input.launching
    ? "Relevé en cours…"
    : free
      ? "Lancer un relevé (sans coût)"
      : `Lancer un relevé (${formatUsd(quote.payableUsd)})`;

  let note: string;
  if (reason === "not_configured") note = "Le service de mesure DataForSEO n'est pas connecté : le relevé est impossible.";
  else if (reason === "cap") note = `Ce relevé (${formatUsd(quote.payableUsd)}) dépasse ce qu'il reste du plafond mensuel (${formatUsd(quote.remainingUsd)}).`;
  else if (free) note = "Aucun coût : les données de moins de 30 jours sont réutilisées.";
  else note = `Vous serez facturé ${formatUsd(quote.payableUsd)} au maximum. Il reste ${formatUsd(quote.remainingUsd)} sur le plafond mensuel.`;

  return { quote, maxCostUsd: quote.payableUsd, free, disabled: reason !== null, reason, buttonLabel, note };
}

/** Texte de la confirmation explicite avant l'envoi. */
export function confirmationText(state: Pick<PanelState, "free" | "maxCostUsd">, actualiser: boolean): string {
  if (state.free) return "Enregistrer un relevé à partir des données en cache ? Aucun coût.";
  const base = `Lancer le relevé pour ${formatUsd(state.maxCostUsd)} au maximum ?`;
  return actualiser ? `${base} Le cache de 30 jours sera ignoré.` : base;
}

/** Message de succès après un relevé. */
export function successMessage(result: { costUsd: number; fromCacheOnly: boolean; created: boolean }): string {
  if (!result.created) return "Aucun changement depuis le dernier relevé : un relevé identique existe déjà. Rien n'a été ajouté.";
  if (result.fromCacheOnly || result.costUsd <= 0) return "Relevé enregistré à partir des données en cache. Coût réel : aucun.";
  return `Relevé enregistré. Coût réel : ${formatUsd(result.costUsd)}.`;
}

// ─────────────────────────────────────────────────────────────
// Messages d'erreur
// ─────────────────────────────────────────────────────────────

export type NoticeKind = "subscription_missing" | "not_configured" | "cap_reached" | "cost_changed" | "site_archived" | "generic";

export interface Failure {
  status: number;
  code: string | null;
  message: string;
}

/** Choisit le type de message selon le statut HTTP et le code applicatif. */
export function noticeKind(f: Pick<Failure, "status" | "code">): NoticeKind {
  // Seul le code fait foi : un 403 sans code (« Origine non autorisée. », relais) ne dit rien de la souscription.
  if (f.code === BACKLINKS_ERROR_CODES.subscriptionMissing) return "subscription_missing";
  if (f.code === BACKLINKS_ERROR_CODES.costChanged) return "cost_changed";
  if (f.code === "cap_reached" || f.status === 402) return "cap_reached";
  if (f.code === "site_archived") return "site_archived";
  // Le serveur donne toujours le code : un 503 sans code vient d'un intermédiaire et ne dit pas qu'un réglage manque.
  if (f.code === "not_configured") return "not_configured";
  return "generic";
}

export const NETWORK_ERROR_MESSAGE = "Le serveur est injoignable. Vérifiez votre connexion, puis réessayez.";

// ─────────────────────────────────────────────────────────────
// Formats et sections
// ─────────────────────────────────────────────────────────────

/** « 35 % » ; inconnu → tiret. */
export function formatShare(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(percent)} %`;
}

/** Variation relative d'un total (fraction), null si l'une des valeurs manque ou si la précédente est nulle. */
export function totalChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / previous;
}

export const TAB_VALUES = ["domaines", "liens", "ancres", "diff", "recuperer", "concurrents", "ecart"] as const;
export type BacklinksTab = (typeof TAB_VALUES)[number];

export const TAB_LABELS: Record<BacklinksTab, string> = {
  domaines: "Domaines référents",
  liens: "Liens",
  ancres: "Ancres",
  diff: "Nouveaux et perdus",
  recuperer: "Liens à récupérer",
  concurrents: "Concurrents",
  ecart: "Écart de liens",
};

/** Onglets qui lisent le dernier relevé du site : ils n'existent qu'à partir du premier relevé. */
const SNAPSHOT_TABS: readonly BacklinksTab[] = ["domaines", "liens", "ancres", "diff", "recuperer"];

/**
 * Onglets affichés : ceux qui lisent un relevé du site exigent qu'il en existe un ; « Concurrents » et « Écart de liens »
 * (qui comparent avec les concurrents suivis, avec leurs propres relevés) sont toujours là.
 */
export function visibleTabs(hasSnapshot: boolean): BacklinksTab[] {
  return TAB_VALUES.filter((tab) => hasSnapshot || !SNAPSHOT_TABS.includes(tab));
}

/** Onglet valide parmi les visibles (repli sur le premier). */
export function resolveTab(tab: BacklinksTab, hasSnapshot: boolean): BacklinksTab {
  const tabs = visibleTabs(hasSnapshot);
  return tabs.includes(tab) ? tab : tabs[0];
}

/** Une phrase d'explication par onglet, pour un non-spécialiste. */
export const TAB_HELP: Record<BacklinksTab, string> = {
  domaines: "Les sites qui parlent de vous. Un « domaine référent » est un site qui fait au moins un lien vers le vôtre.",
  liens: "Chaque lien un par un : la page qui parle de vous et la page de votre site qu'elle montre.",
  ancres: "L'« ancre » est le texte cliquable d'un lien : il dit aux moteurs de recherche de quoi parle la page visée.",
  diff: "Ce qui a changé entre vos deux derniers relevés : liens gagnés et liens perdus.",
  recuperer: "Des sites envoient vers des pages disparues : à rediriger pour ne pas perdre ces liens.",
  concurrents: "Votre « autorité » (note de 0 à 100 sur la force de votre site) face à celle de vos concurrents.",
  ecart: "Les sites qui citent vos concurrents mais pas vous : de bons candidats à contacter.",
};

export interface NextStep {
  text: string;
  /** Onglet à ouvrir pour agir. */
  tab?: BacklinksTab;
}

/** « Quoi faire ensuite » : la première situation qui s'applique, sans aucun calcul nouveau. */
export function nextStep(input: { brokenLinks: number | null; spamAverage: number | null; spamWatchFrom: number; lostDomains: number | null }): NextStep {
  const { brokenLinks, spamAverage, spamWatchFrom, lostDomains } = input;
  if (brokenLinks !== null && brokenLinks > 0) {
    return { text: `Des liens mènent vers des pages qui ne répondent plus (${brokenLinks}). Commencez par les récupérer.`, tab: "recuperer" };
  }
  if (spamAverage !== null && spamAverage >= spamWatchFrom) {
    return { text: "Le score de spam moyen est élevé : regardez les sites à surveiller avant toute décision.", tab: "domaines" };
  }
  if (lostDomains !== null && lostDomains > 0) {
    return { text: `Des sites ne parlent plus de vous (${lostDomains}). Voyez lesquels.`, tab: "diff" };
  }
  return { text: "Rien d'urgent. Pour gagner de nouveaux liens, cherchez les sites qui citent vos concurrents mais pas vous.", tab: "ecart" };
}

/** Résumé texte de la courbe d'autorité, pour les lecteurs d'écran. */
export function curveSummary(points: Array<{ date: string; authority: number | null }>, formatDate: (iso: string) => string): string {
  const known = points.filter((p) => p.authority !== null);
  if (known.length === 0) return "Aucune donnée d'autorité.";
  const first = known[0];
  const last = known[known.length - 1];
  if (known.length === 1) return `Un seul point : autorité de ${last.authority} sur 100 au ${formatDate(last.date)}.`;
  const diff = (last.authority as number) - (first.authority as number);
  const trend = diff === 0 ? "stable" : diff > 0 ? `en hausse de ${diff} points` : `en baisse de ${Math.abs(diff)} points`;
  return `Autorité du domaine ${trend}, de ${first.authority} le ${formatDate(first.date)} à ${last.authority} le ${formatDate(last.date)}.`;
}

const DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** « 12 octobre 2026 » à partir d'une date ISO (complète ou AAAA-MM-JJ) ; invalide → tiret. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "—" : DAY.format(d);
}

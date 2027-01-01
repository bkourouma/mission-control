/**
 * Fonctions pures du panneau « Mises en ligne » : libellés, variation et devis du relevé à la demande (aucun DOM).
 * Le flux payant reçoit `request` en paramètre : le devis (dryRun) n'envoie rien, seul `confirmRefresh` dépense.
 */
import { releveErrorMessage } from "@/components/seo/positions/overview/releve-api";
import { formatDateTimeFr } from "@/components/seo/positions/overview/releve-logic";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { formatLongDate, formatShortDate } from "@/components/seo/ui/format";
import { RANK_DEVICE_LABELS, type RankDevice } from "@/lib/seo/rank-types";
import { ON_DEMAND_MAX_KEYWORDS, type OnDemandRequestBody, type OnDemandResponse } from "@/lib/seo/rank-releve-types";
import type { GscWindow, ReleaseHorizonView, ReleasePoint } from "@/lib/seo/releases/types";

/** Nombre de mises en ligne dépliées ; les plus anciennes sont repliées. */
export const RELEASES_OPEN = 3;

export function positionLabel(point: Pick<ReleasePoint, "position">): string {
  return point.position === null ? "hors top 100" : String(point.position);
}

/** Date du relevé : courte à l'écran, complète (heure comprise) au survol. */
export function pointDate(point: Pick<ReleasePoint, "checkedAt">): { short: string; full: string } {
  return { short: formatShortDate(point.checkedAt.slice(0, 10)), full: formatDateTimeFr(point.checkedAt) };
}

export const releaseDateLabel = (iso: string): string => formatLongDate(iso.slice(0, 10));

/**
 * Écart de places, formulé sans jugement : « +3 places » = 3 places plus haut dans Google. `null` = rien à comparer.
 * Un relevé « à confirmer » ne donne aucun écart.
 */
export function variationLabel(before: ReleasePoint | null, after: ReleasePoint | null): string | null {
  if (!before || !after || before.suspect || after.suspect) return null;
  const from = before.position;
  const to = after.position;
  if (from === null && to === null) return "toujours hors top 100";
  if (from === null) return "entrée dans le top 100";
  if (to === null) return "sortie du top 100";
  const delta = from - to;
  if (delta === 0) return "stable";
  return `${delta > 0 ? "+" : "-"}${Math.abs(delta)} ${Math.abs(delta) > 1 ? "places" : "place"}`;
}

/** État d'une échéance. */
export function horizonStatusLabel(horizon: Pick<ReleaseHorizonView, "status" | "dueAt">, now: Date = new Date()): string {
  if (horizon.status === "DONE") return "terminé";
  if (horizon.status === "INSUFFICIENT") return "données insuffisantes";
  const due = releaseDateLabel(horizon.dueAt);
  return new Date(horizon.dueAt).getTime() > now.getTime() ? `en attente (à partir du ${due})` : `en attente d'un relevé (attendu depuis le ${due})`;
}

/** Cellule d'une échéance sans relevé retenu. */
export function emptyAfterLabel(status: ReleaseHorizonView["status"]): string {
  return status === "PENDING" ? "en attente" : "données insuffisantes";
}

/** Nombre de jours de la fenêtre, bornes incluses. */
export function windowDays(window: Pick<GscWindow, "from" | "to">): number {
  return Math.round((Date.parse(`${window.to}T00:00:00Z`) - Date.parse(`${window.from}T00:00:00Z`)) / 86_400_000) + 1;
}

export const isPartialWindow = (window: GscWindow): boolean => window.daysWithData < windowDays(window);

// ── Relevé à la demande (payant) ─────────────────────────────

export const REFRESH_DEVICES: RankDevice[] = ["desktop", "mobile"];

/** `acceptedUsd` : montant confirmé à l'écran ; la route refuse (409) si le devis recalculé est plus élevé. */
export type ReleveRequest = (siteId: string, body: OnDemandRequestBody & { acceptedUsd?: number }) => Promise<OnDemandResponse>;

export interface RefreshQuote {
  /** Mots-clés chiffrés (ON_DEMAND_MAX_KEYWORDS au plus). */
  keywordIds: string[];
  /** Nombre de mots-clés laissés de côté par cette limite. */
  omitted: number;
  devices: { device: RankDevice; response: OnDemandResponse }[];
  estimatedUsd: number;
  remainingUsd: number;
  /** Nombre de relevés acceptés (mots-clés x appareils). */
  accepted: number;
  /** Chaque devis ignore l'autre : le total peut dépasser le budget restant. */
  overBudget: boolean;
}

/** Devis pour les deux appareils : uniquement des appels `dryRun`, rien n'est envoyé ni facturé. */
export async function quoteRefresh(siteId: string, keywordIds: readonly string[], request: ReleveRequest): Promise<RefreshQuote> {
  const ids = keywordIds.slice(0, ON_DEMAND_MAX_KEYWORDS);
  const devices: RefreshQuote["devices"] = [];
  for (const device of REFRESH_DEVICES) devices.push({ device, response: await request(siteId, { keywordIds: ids, device, dryRun: true }) });
  const estimatedUsd = devices.reduce((sum, d) => sum + (d.response.accepted.length > 0 ? d.response.estimatedUsd : 0), 0);
  const remainingUsd = Math.min(...devices.map((d) => d.response.budget.remainingUsd));
  return {
    keywordIds: ids,
    omitted: keywordIds.length - ids.length,
    devices,
    estimatedUsd,
    remainingUsd,
    accepted: devices.reduce((sum, d) => sum + d.response.accepted.length, 0),
    overBudget: estimatedUsd > remainingUsd + 1e-9,
  };
}

export interface RefreshOutcome {
  device: RankDevice;
  response: OnDemandResponse | null;
  error: unknown;
}

/**
 * Dépense confirmée : un envoi par appareil ayant des mots-clés acceptés, limité à ces mots-clés (jamais plus que le devis).
 * Arrêt à la première erreur : on n'engage pas d'autre dépense après un échec.
 */
export async function confirmRefresh(siteId: string, quote: RefreshQuote, request: ReleveRequest): Promise<RefreshOutcome[]> {
  const outcomes: RefreshOutcome[] = [];
  for (const { device, response } of quote.devices) {
    const keywordIds = response.accepted.map((a) => a.keywordId);
    if (keywordIds.length === 0) continue;
    try {
      outcomes.push({ device, response: await request(siteId, { keywordIds, device, acceptedUsd: response.estimatedUsd }), error: null });
    } catch (error) {
      outcomes.push({ device, response: null, error });
      break;
    }
  }
  return outcomes;
}

/** Message d'erreur affichable : celui du serveur, sans nom de réglage. */
export const refreshErrorMessage = (err: unknown): string => plainServerMessage(releveErrorMessage(err));

/** Notification d'un envoi : réussite ou échec, précédé de l'appareil. */
export function outcomeNotice({ device, response, error }: RefreshOutcome): { ok: boolean; text: string } {
  const label = RANK_DEVICE_LABELS[device];
  if (!response) return { ok: false, text: `${label} : ${refreshErrorMessage(error)}` };
  const fallback = response.launched ? "relevé lancé." : "aucun relevé n'a été lancé.";
  return { ok: response.launched, text: `${label} : ${plainServerMessage(response.message || fallback)}` };
}

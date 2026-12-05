/**
 * Logique PURE du panneau « Écart de liens » (adresses d'API, offre de lancement, pagination, libellés, messages).
 * Testée dans link-gap-logic.test.ts. Les domaines sont des DONNÉES non fiables : affichés en texte, jamais en HTML.
 */
import { formatUsd } from "@/lib/seo/backlinks/cost";
import type { LinkGapEnvelope, LinkGapRow } from "@/lib/seo/backlinks/link-gap";
import { BACKLINKS_ERROR_CODES, type SurveyQuote } from "@/lib/seo/backlinks/types";
import { BacklinksApiError, DASH, apiErrorMessage, refreshCostUsd } from "./table-logic";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/backlinks/ecart-liens`;

export const linkGapUrl = (siteId: string): string => base(siteId);
export const linkGapExportUrl = (siteId: string): string => `${base(siteId)}/export`;

/** Lignes affichées par page du tableau. */
export const LINK_GAP_PAGE_SIZE = 50;

export interface LinkGapOffer {
  /** null = rien à proposer. */
  kind: "analyze" | "refresh" | null;
  /** Montant à confirmer, en dollars (valeur de `maxCostUsd`). */
  costUsd: number;
  actualiser: boolean;
  /** false = bouton grisé (plafond dépassé). */
  enabled: boolean;
}

/** Ce que le bouton propose : analyser les concurrents manquants, ou tout actualiser (coût plein) quand tout est en cache. */
export function linkGapOffer(envelope: Pick<LinkGapEnvelope, "status" | "quote">): LinkGapOffer {
  const { status, quote } = envelope;
  if (status === "needs_call") return { kind: "analyze", costUsd: quote.payableUsd, actualiser: false, enabled: !quote.exceedsCap };
  if (status === "ready" && quote.lines.length > 0) {
    const cost = refreshCostUsd(quote);
    return { kind: "refresh", costUsd: cost, actualiser: true, enabled: cost <= quote.remainingUsd };
  }
  return { kind: null, costUsd: 0, actualiser: false, enabled: false };
}

/** Texte de la confirmation du coût. */
export function linkGapConfirmationText(offer: LinkGapOffer): string {
  const amount = formatUsd(offer.costUsd);
  return offer.kind === "refresh"
    ? `Cette actualisation ignore les données en cache et sera facturée jusqu'à ${amount} sur votre compte DataForSEO. Voulez-vous continuer ?`
    : `Cette analyse sera facturée jusqu'à ${amount} sur votre compte DataForSEO. Voulez-vous continuer ?`;
}

/** Résumé du devis : « 1 concurrent déjà en cache (gratuit), 2 à analyser ». */
export function quoteCacheSummary(quote: SurveyQuote): string {
  const cached = quote.lines.filter((l) => l.cached).length;
  const toPay = quote.lines.length - cached;
  const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
  const parts: string[] = [];
  if (cached > 0) parts.push(`${plural(cached, "concurrent")} déjà en cache (gratuit)`);
  if (toPay > 0) parts.push(`${toPay} à analyser`);
  return parts.join(", ") || "Aucun concurrent à analyser";
}

/** Message d'un échec (le message du serveur, en français, l'emporte sauf cas connus). */
export function linkGapErrorMessage(error: unknown): string {
  if (error instanceof BacklinksApiError && error.code === BACKLINKS_ERROR_CODES.costChanged) {
    return "Le prix a changé depuis le devis que vous avez vu. Rien n'a été facturé : relisez le devis mis à jour, puis relancez l'analyse.";
  }
  if (error instanceof BacklinksApiError && error.status === 402 && /^Erreur \d+$/.test(error.message)) {
    return "Le plafond mensuel de dépenses est atteint : aucune nouvelle analyse payante n'est possible ce mois-ci.";
  }
  return apiErrorMessage(error);
}

/** true = erreur « devis modifié » (on propose de relire le devis). */
export function isCostChanged(error: unknown): boolean {
  return error instanceof BacklinksApiError && error.code === BACKLINKS_ERROR_CODES.costChanged;
}

/** Une page de lignes (page à partir de 1, bornée). */
export function pageOf<T>(rows: readonly T[], page: number, pageSize: number = LINK_GAP_PAGE_SIZE): { items: T[]; page: number; pageCount: number } {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(pageCount, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)));
  return { items: rows.slice((current - 1) * pageSize, current * pageSize), page: current, pageCount };
}

/** Score de spam : « 12 / 100 » ; absent → « — ». */
export function formatSpamScore(score: number | null | undefined): string {
  if (typeof score !== "number" || !Number.isFinite(score)) return DASH;
  return `${Math.round(score)} / 100`;
}

/** Concurrents tronqués (seuls les mieux classés sont gardés) : liste des domaines. */
export function truncatedCompetitors(envelope: Pick<LinkGapEnvelope, "data">): string[] {
  return envelope.data ? envelope.data.competitors.filter((c) => c.truncated).map((c) => c.domain) : [];
}

/** Libellé accessible d'une ligne : « annuaire.ci lie 2 concurrents sur 3 ». */
export function rowSummary(row: Pick<LinkGapRow, "domain" | "competitorCount">, analyzed: number): string {
  const n = row.competitorCount;
  return `${row.domain} fait un lien vers ${n} concurrent${n > 1 ? "s" : ""}${analyzed > 0 ? ` sur ${analyzed}` : ""}`;
}

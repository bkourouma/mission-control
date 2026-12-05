/**
 * Logique PURE des trois tableaux d'opportunités Search Console (À portée de main, Cannibalisation, Contenus en déclin) :
 * libellés, phrases d'état, lignes d'export CSV, choix des liens. Aucun import de Prisma ni de Node (importable côté client) ;
 * les seuils de la règle « à portée de main » arrivent en props depuis la page serveur ; ceux du déclin viennent de `gsc-decline-rule`.
 */
import { formatCount, formatSignedPercent } from "@/components/seo/ui/format";
import { DECLINE_MIN_DROP_CLICKS, DECLINE_MIN_DROP_RATIO, DECLINE_MIN_PREVIOUS_CLICKS } from "@/lib/seo/gsc-decline-rule";
import type { CannibalRow, DeclineRow, DeclineWindows, QueryLoss } from "@/lib/seo/gsc-opportunities";
import { optimizePageHref } from "@/lib/seo/gsc-optimize-href";
import { formatRangeFr } from "@/lib/seo/period";

/** Seuils de la règle « à portée de main », fournis par le serveur (valeurs de generators-search.ts). */
export interface StrikingThresholds {
  minPosition: number;
  maxPosition: number;
  minImpressions: number;
  targetPosition: number;
}

const ordinal = (n: number): string => (n === 1 ? "1re" : `${n}e`);

// ── Liens ────────────────────────────────────────────────────

/** Lien interne « Optimiser cette page » ; null sans page (le lien est alors désactivé). */
export function optimizeLink(siteId: string, page: string | null | undefined, keyword: string | null | undefined): string | null {
  if (!page || page.trim() === "") return null;
  return optimizePageHref(siteId, page, keyword ?? null);
}

// ── À portée de main ─────────────────────────────────────────

export function curveSentence(source: "site" | "standard", targetPosition = 3): string {
  const curve = source === "site" ? "courbe de clics mesurée sur votre site" : "courbe moyenne du marché";
  return `Les clics attendus en position ${targetPosition} sont estimés avec la ${curve}.`;
}

export function strikingEmptyText(t: StrikingThresholds): string {
  return `Aucune requête entre la ${ordinal(t.minPosition)} et la ${ordinal(t.maxPosition)} position avec au moins ${formatCount(t.minImpressions)} impressions sur cette période.`;
}

// ── Cannibalisation ──────────────────────────────────────────

export function cannibalEmptyText(): string {
  return "Aucune requête n'est partagée par plusieurs pages sur cette période.";
}

export function reasonLabel(reason: CannibalRow["preferredReason"]): string {
  return reason === "clicks" ? "plus de clics" : "mieux placée";
}

/** Lignes d'export : une par requête et par page. */
export interface CannibalCsvLine {
  query: string;
  queryImpressions: number;
  page: string;
  impressionsShare: number;
  impressions: number;
  clicks: number;
  position: number;
  preferred: "oui" | "non";
  reason: string;
}

export function cannibalCsvLines(rows: readonly CannibalRow[]): CannibalCsvLine[] {
  return rows.flatMap((r) =>
    r.pages.map((p) => ({
      query: r.query,
      queryImpressions: r.impressions,
      page: p.page,
      impressionsShare: Number((p.share * 100).toFixed(1)),
      impressions: p.impressions,
      clicks: p.clicks,
      position: Number(p.position.toFixed(1)),
      preferred: p.page === r.preferredPage ? ("oui" as const) : ("non" as const),
      reason: p.page === r.preferredPage ? reasonLabel(r.preferredReason) : "",
    })),
  );
}

// ── Contenus en déclin ───────────────────────────────────────

export function declineWindowsSentence(w: DeclineWindows): string {
  return `Fenêtre récente : ${formatRangeFr(w.current)}, comparée aux 90 jours précédents : ${formatRangeFr(w.previous)}.`;
}

export function declineThresholdsSentence(): string {
  return `Une page est signalée si elle avait au moins ${DECLINE_MIN_PREVIOUS_CLICKS} clics sur la période précédente et en a perdu au moins ${DECLINE_MIN_DROP_CLICKS}, soit au moins ${Math.round(DECLINE_MIN_DROP_RATIO * 100)} %.`;
}

export const DECLINE_EMPTY_TEXT = "Aucune page en net recul sur les 90 derniers jours.";
export const DECLINE_NO_DATA_TEXT = "Pas encore assez de données Search Console pour comparer deux périodes de 90 jours.";

/** Comparaison avec la même période l'an dernier : texte seul (la pastille est ajoutée par le composant quand elle existe). */
export function yearAgoText(row: Pick<DeclineRow, "yearAgoClicks" | "yearAgoChange">): string {
  if (row.yearAgoClicks === null) return "historique insuffisant";
  if (row.yearAgoChange === null) return "aucun clic l'an dernier";
  return formatSignedPercent(row.yearAgoChange, 0);
}

/** « requête (−12) » */
export function lossText(l: QueryLoss): string {
  return `${l.query} (${formatSignedDelta(l.delta)})`;
}

export function formatSignedDelta(n: number): string {
  const v = Math.round(n);
  return v === 0 ? "0" : `${v > 0 ? "+" : "\u2212"}${formatCount(Math.abs(v))}`;
}

/** Texte de l'export CSV des requêtes perdantes. */
export function lossesCsv(losses: readonly QueryLoss[]): string {
  return losses.map(lossText).join(" | ");
}

/** Mot-clé proposé pour l'optimisation d'une page en déclin : la première requête perdante. */
export function declineKeyword(row: Pick<DeclineRow, "losses">): string | null {
  return row.losses[0]?.query ?? null;
}


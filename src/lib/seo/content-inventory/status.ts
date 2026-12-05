import type { InventoryAuditFacts, InventoryGscFacts, InventorySignals, InventorySources, InventoryStatus } from "./types";

// Règle de déclin UNIQUE, partagée avec l'onglet « Contenus en déclin » : voir src/lib/seo/gsc-decline-rule.ts.
export { DECLINE_MIN_DROP_CLICKS, DECLINE_MIN_DROP_RATIO, DECLINE_MIN_PREVIOUS_CLICKS, clicksTrend, isDecliningClicks } from "@/lib/seo/gsc-decline-rule";

/** Nombre maximum de requêtes citées dans une raison. */
export const REASON_MAX_QUERIES = 3;

const nf = new Intl.NumberFormat("fr-FR");
const n = (v: number) => nf.format(v).replace(/[\u202f\u00a0]/g, " ");

function quoted(queries: readonly string[]): string {
  const shown = queries.slice(0, REASON_MAX_QUERIES).map((q) => `« ${q} »`);
  const more = queries.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` et ${more} autre${more > 1 ? "s" : ""}` : "");
}

/** Statut d'une page et raisons en français. Priorité : non évalué, en baisse, cannibalisée, à portée de main, sans trafic, performante, à surveiller. */
export function inventoryStatus(
  input: { audit: InventoryAuditFacts | null; gsc: InventoryGscFacts | null; signals: InventorySignals },
  sources: InventorySources,
): { status: InventoryStatus; reasons: string[] } {
  const { audit, gsc, signals } = input;
  if (!sources.hasGsc) {
    return { status: "non-evalue", reasons: ["Search Console n'est pas reliée : impossible de juger le trafic."] };
  }

  const reasons: string[] = [];
  const state: { status: InventoryStatus | null } = { status: null };
  const set = (s: InventoryStatus, reason: string) => {
    state.status ??= s;
    reasons.push(reason);
  };

  if (gsc?.declining) {
    const pct = gsc.trend === null ? null : Math.round(Math.abs(gsc.trend) * 100);
    set(
      "a-rafraichir",
      pct === null
        ? `Clics en baisse sur 90 jours (${n(gsc.previousClicks90)} → ${n(gsc.clicks90)}).`
        : `Clics en baisse de ${pct} % sur 90 jours (${n(gsc.previousClicks90)} → ${n(gsc.clicks90)}).`,
    );
  }
  if (signals.cannibalQueries.length > 0) {
    set("a-fusionner", `Se dispute ${quoted(signals.cannibalQueries)} avec une autre page de votre site.`);
  }
  if (signals.strikingQueries.length > 0) {
    set("a-renforcer", `À portée de main sur ${quoted(signals.strikingQueries)} : un peu de travail suffit pour gagner des places.`);
  }

  const impressions90 = gsc?.impressions90 ?? 0;
  const clicks90 = gsc?.clicks90 ?? 0;
  const codeOk = audit !== null && (audit.statusCode === null || (audit.statusCode >= 200 && audit.statusCode < 300));
  if (audit && audit.indexable && codeOk && impressions90 === 0) {
    set("sans-trafic", "Page en ligne et indexable, mais aucune impression sur Google en 90 jours.");
  }
  if (state.status === null && clicks90 > 0) {
    set("performant", `${n(clicks90)} clic${clicks90 > 1 ? "s" : ""} sur 90 jours.`);
  }
  if (state.status === null) {
    const why: string[] = [];
    if (audit && !audit.indexable) why.push("La page n'est pas indexable.");
    if (audit && audit.statusCode !== null && !(audit.statusCode >= 200 && audit.statusCode < 300)) {
      why.push(`Le code HTTP est en erreur (${audit.statusCode}).`);
    }
    if (impressions90 > 0 && clicks90 === 0) why.push(`Visible sur Google (${n(impressions90)} impressions en 90 jours) mais sans aucun clic.`);
    if (!audit && sources.hasAudit) why.push("Absente du dernier audit du site.");
    if (why.length === 0) why.push("Aucun signal fort : à suivre.");
    state.status = "a-surveiller";
    reasons.push(...why);
  }

  if (signals.preferredFor.length > 0) {
    reasons.push(`Aussi page à privilégier pour ${quoted(signals.preferredFor)}.`);
  }
  return { status: state.status ?? "a-surveiller", reasons };
}

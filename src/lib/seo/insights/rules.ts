/**
 * Règles des « Points d'attention » : une fonction PURE par règle (entrées = agrégats déjà calculés), qui renvoie un
 * constat ou null. Aucun accès à la base ni à Internet ici.
 */
import type {
  AuditInput,
  BrandClicksInput,
  GscTotals,
  InsightCandidate,
  InsightLinks,
  KeywordExit,
  PageExit,
  PageSample,
  SourcesInput,
} from "./types";

// ── Seuils ───────────────────────────────────────────────────

export const INSIGHTS_MAX = 6;
/** Chute des clics de marque (part relative) à partir de laquelle on signale. */
export const BRAND_DROP_MIN = 0.3;
/** Au-dessus de cette chute, le constat est critique. */
export const BRAND_DROP_CRITICAL = 0.5;
/** Clics de marque minimum sur la période précédente. */
export const BRAND_MIN_PREVIOUS_CLICKS = 20;
export const TOP_NO_CLICK_MAX_POSITION = 3;
export const TOP_NO_CLICK_MIN_IMPRESSIONS = 20;
/** Baisse relative du taux de clic à partir de laquelle on signale. */
export const CTR_DROP_MIN = 0.25;
/** Variation de position moyenne (en places) en dessous de laquelle la position est dite stable. */
export const CTR_POSITION_STABLE_DELTA = 1;
export const CTR_MIN_IMPRESSIONS = 500;
export const EXIT_TOP = 10;
export const EXIT_MIN_PREVIOUS_IMPRESSIONS = 50;
export const AUDIT_HEALTH_MIN = 99.5;
export const AUDIT_OPTIMIZATION_LOW = 70;
/** Nombre de pages citées dans le texte. */
export const LISTED_PAGES = 3;

export const PERIOD_TEXT = "28 derniers jours comparés aux 28 précédents";
export const PERIOD_CURRENT_TEXT = "28 derniers jours";

// ── Aides de mise en forme ───────────────────────────────────

const nf = (n: number, digits = 0) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n).replace(/[\u202f\u00a0]/g, " ").replace("\u2212", "-");

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

/** Minuscules sans accents, pour comparer une requête à un terme de marque. */
export function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/**
 * Termes de marque d'un site : `Site.brandTerms` (JSON tableau de textes, illisible = vide), à défaut le nom du site.
 * Résultat normalisé (minuscules, sans accents), sans doublon ni terme d'un seul caractère.
 */
export function resolveBrandTerms(brandTermsJson: string | null | undefined, siteName: string): string[] {
  let parsed: unknown = [];
  if (brandTermsJson) {
    try {
      parsed = JSON.parse(brandTermsJson);
    } catch {
      parsed = [];
    }
  }
  const clean = (list: unknown[]) => [...new Set(list.filter((t): t is string => typeof t === "string").map(normalizeText).filter((t) => t.length >= 2))];
  const terms = Array.isArray(parsed) ? clean(parsed) : [];
  return terms.length > 0 ? terms : clean([siteName]);
}

/** Vrai si la requête contient un des termes (déjà normalisés). */
export function isBrandQuery(query: string, terms: readonly string[]): boolean {
  const q = normalizeText(query);
  return terms.some((t) => q.includes(t));
}

/** Chemin lisible d'une adresse complète (« https://x.fr/en?a=1 » → « /en »). */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname || "/";
  } catch {
    return url;
  }
}

const avgPosition = (t: GscTotals) => (t.impressions > 0 ? t.positionSum / t.impressions : null);

// ── 1. Marque ────────────────────────────────────────────────

export function brandDropRule(input: BrandClicksInput | null, links: InsightLinks): InsightCandidate | null {
  if (!input || input.clicksPrevious < BRAND_MIN_PREVIOUS_CLICKS) return null;
  const drop = (input.clicksPrevious - input.clicksCurrent) / input.clicksPrevious;
  if (drop < BRAND_DROP_MIN) return null;
  const pct = Math.round(drop * 100);
  return {
    id: "brand-clicks-drop",
    severity: drop >= BRAND_DROP_CRITICAL ? "critical" : "warning",
    title: `Les recherches sur votre marque ont perdu ${pct} % de leurs clics (${nf(input.clicksPrevious)} → ${nf(input.clicksCurrent)})`,
    figure: `-${pct} %`,
    period: PERIOD_TEXT,
    action: "Vérifiez que votre site apparaît toujours en première position quand on tape son nom, et qu'aucune page importante n'a été retirée de Google.",
    href: links.queries,
    hrefLabel: "Voir les requêtes",
    magnitude: drop,
  };
}

// ── 2. Pages très haut, sans clic ────────────────────────────

export function topNoClickRule(pages: PageSample[] | null, links: InsightLinks): InsightCandidate | null {
  if (!pages) return null;
  const hits = pages.filter((p) => p.clicks === 0 && p.impressions >= TOP_NO_CLICK_MIN_IMPRESSIONS && p.position <= TOP_NO_CLICK_MAX_POSITION);
  if (hits.length === 0) return null;
  const worst = [...hits].sort((a, b) => b.impressions - a.impressions).slice(0, LISTED_PAGES);
  const describe = (p: PageSample) => `${pagePath(p.page)} (position ${nf(p.position, 1)}, ${nf(p.impressions)} impressions)`;
  const title =
    hits.length === 1
      ? `La page ${pagePath(worst[0].page)} apparaît en position ${nf(worst[0].position, 1)} (${nf(worst[0].impressions)} impressions) sans aucun clic`
      : `${hits.length} pages apparaissent tout en haut de Google sans aucun clic : ${worst.map(describe).join(", ")}${hits.length > worst.length ? "…" : ""}`;
  return {
    id: "top-no-click",
    severity: "warning",
    title,
    figure: `${hits.length} ${plural(hits.length, "page", "pages")}`,
    period: PERIOD_CURRENT_TEXT,
    action: "Revoyez le titre et la description de ces pages pour donner envie de cliquer.",
    href: links.pages,
    hrefLabel: "Voir les pages",
    magnitude: Math.min(1, hits.length / 10),
  };
}

// ── 3. Taux de clic en baisse à position stable ──────────────

export function ctrDropRule(totals: { current: GscTotals; previous: GscTotals } | null, links: InsightLinks): InsightCandidate | null {
  if (!totals) return null;
  const { current, previous } = totals;
  if (current.impressions < CTR_MIN_IMPRESSIONS || previous.impressions < CTR_MIN_IMPRESSIONS) return null;
  const posNow = avgPosition(current);
  const posBefore = avgPosition(previous);
  if (posNow === null || posBefore === null || Math.abs(posNow - posBefore) >= CTR_POSITION_STABLE_DELTA) return null;
  const ctrNow = current.clicks / current.impressions;
  const ctrBefore = previous.clicks / previous.impressions;
  if (ctrBefore <= 0) return null;
  const drop = (ctrBefore - ctrNow) / ctrBefore;
  if (drop < CTR_DROP_MIN) return null;
  const pct = Math.round(drop * 100);
  const rate = (r: number) => `${nf(r * 100, 1)} %`;
  return {
    id: "ctr-drop-stable-position",
    severity: "warning",
    title: `Le taux de clic a baissé de ${pct} % (${rate(ctrBefore)} → ${rate(ctrNow)}) alors que votre position moyenne dans Google reste stable (${nf(posNow, 1)})`,
    figure: `-${pct} %`,
    period: PERIOD_TEXT,
    action: "Vos résultats sont aussi bien placés mais attirent moins : retravaillez les titres et descriptions des pages les plus vues, et regardez si de nouveaux encarts Google les poussent vers le bas.",
    href: links.searchConsole,
    hrefLabel: "Ouvrir la Search Console",
    magnitude: drop,
  };
}

// ── 4. Sorties du top 10 ─────────────────────────────────────

const deviceSuffix = (device: KeywordExit["device"]) => (device ? ` sur ${device === "mobile" ? "mobile" : "ordinateur"}` : "");

export function top10ExitRule(pages: PageExit[] | null, keywords: KeywordExit[] | null, links: InsightLinks): InsightCandidate | null {
  const outPages = (pages ?? []).filter((p) => p.previousPosition <= EXIT_TOP && p.position > EXIT_TOP && p.previousImpressions >= EXIT_MIN_PREVIOUS_IMPRESSIONS);
  const outKeywords = (keywords ?? []).filter((k) => k.previousPosition <= EXIT_TOP && (k.position === null || k.position > EXIT_TOP));
  if (outPages.length === 0 && outKeywords.length === 0) return null;
  const parts: string[] = [];
  if (outPages.length > 0) parts.push(`${outPages.length} ${plural(outPages.length, "page", "pages")}`);
  if (outKeywords.length > 0) parts.push(`${outKeywords.length} ${plural(outKeywords.length, "mot-clé suivi", "mots-clés suivis")}`);
  const examples = [...outPages]
    .sort((a, b) => b.previousImpressions - a.previousImpressions)
    .slice(0, LISTED_PAGES)
    .map((p) => `${pagePath(p.page)} (position ${nf(p.previousPosition, 1)} → ${nf(p.position, 1)})`);
  if (examples.length === 0) {
    examples.push(...outKeywords.slice(0, LISTED_PAGES).map((k) => `« ${k.query} » (position ${nf(k.previousPosition)} → ${k.position === null ? "hors du top 100" : nf(k.position)}${deviceSuffix(k.device)})`));
  }
  const total = outPages.length + outKeywords.length;
  const others = total - examples.length;
  return {
    id: "top10-exit",
    severity: "warning",
    title: `${parts.join(" et ")} ${total > 1 ? "ne sont" : "n'est"} plus dans les 10 premiers résultats de Google : ${examples.join(", ")}${others > 0 ? ` et ${others} ${plural(others, "autre", "autres")}` : ""}`,
    figure: parts.join(" et "),
    period: outPages.length > 0 ? PERIOD_TEXT : "Dernier relevé de positions comparé au précédent",
    action: "Relisez ces pages, étoffez leur contenu et vérifiez qu'elles reçoivent des liens depuis vos autres pages.",
    href: outPages.length > 0 ? links.pages : links.positions,
    hrefLabel: outPages.length > 0 ? "Voir les pages" : "Voir les positions",
    magnitude: Math.min(1, total / 10),
  };
}

// ── 5. Score d'optimisation ──────────────────────────────────

export function auditGapRule(audit: AuditInput | null, links: InsightLinks): InsightCandidate | null {
  if (!audit || audit.healthScore === null || audit.healthScore < AUDIT_HEALTH_MIN) return null;
  const lowOpt = audit.optimizationScore !== null && audit.optimizationScore < AUDIT_OPTIMIZATION_LOW;
  if (!lowOpt && audit.warningCount <= 0) return null;
  const health = nf(audit.healthScore);
  const opt = audit.optimizationScore !== null ? ` (optimisation ${nf(audit.optimizationScore)} / 100)` : "";
  const title =
    audit.warningCount > 0
      ? `Santé ${health} / 100, mais ${nf(audit.warningCount)} ${plural(audit.warningCount, "avertissement reste", "avertissements restent")} à traiter${opt}`
      : `Santé ${health} / 100, mais le score d'optimisation n'est que de ${nf(audit.optimizationScore ?? 0)} / 100`;
  return {
    id: "audit-optimization-gap",
    severity: "warning",
    title,
    figure: audit.warningCount > 0 ? `${nf(audit.warningCount)} ${plural(audit.warningCount, "avertissement", "avertissements")}` : `${nf(audit.optimizationScore ?? 0)} / 100`,
    period: audit.finishedOn ? `Dernier audit réussi, le ${formatFrDate(audit.finishedOn)}` : "Dernier audit réussi",
    action: "Un score de santé parfait ne veut pas dire que tout est optimisé : ouvrez l'audit et traitez les avertissements les plus fréquents.",
    href: links.audit,
    hrefLabel: "Ouvrir l'audit",
    magnitude: Math.min(1, audit.warningCount / 500),
  };
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
function formatFrDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const day = Number(m[3]);
  return `${day === 1 ? "1er" : day} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

// ── 6. Sources non reliées ───────────────────────────────────

export function missingSourcesRule(sources: SourcesInput, links: InsightLinks): InsightCandidate | null {
  const missing: string[] = [];
  if (!sources.gsc) missing.push("Google Search Console");
  if (!sources.ga4) missing.push("Google Analytics 4");
  if (!sources.umami) missing.push("Umami");
  if (missing.length === 0) return null;
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} et ${missing[missing.length - 1]}` : missing[0];
  return {
    id: "sources-missing",
    severity: sources.gsc ? "info" : "warning",
    title: `${missing.length > 1 ? "Ces sources ne sont pas reliées" : "Cette source n'est pas reliée"} à ce site : ${list}`,
    figure: `${missing.length} ${plural(missing.length, "source manquante", "sources manquantes")}`,
    period: "Configuration actuelle du site",
    action: sources.gsc
      ? "Reliez-les dans les paramètres du site pour compléter les chiffres de cette page."
      : "Reliez d'abord la Search Console dans les paramètres du site : sans elle, aucune donnée de recherche n'est disponible.",
    href: links.settings,
    hrefLabel: "Ouvrir les paramètres",
    magnitude: missing.length / 3,
  };
}

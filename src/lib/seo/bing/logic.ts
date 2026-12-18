/**
 * Bing Webmaster Tools — calculs purs (aucun accès réseau ni base) : lecture des réponses de l'API, choix du site Bing,
 * agrégats d'une période et conseils d'optimisation. Testés dans logic.test.ts.
 */
import { normalizeHost } from "@/lib/search";
import type { BingAdvice, BingCrawlDayDto, BingFeedDto, BingRowStat, BingTotals } from "./types";

// ─────────────────────────────────────────────────────────────
// Lecture des réponses de l'API
// ─────────────────────────────────────────────────────────────

/**
 * « /Date(1316156400000-0700)/ » → « 2011-09-16 ». Le nombre est un instant UTC ; le décalage donne le fuseau dans lequel
 * Bing compte la journée (minuit du Pacifique = 07:00 UTC) : on lit le jour dans ce fuseau. Null si illisible.
 */
export function parseBingDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(value.trim());
  if (!m) return null;
  let ms = Number(m[1]);
  if (m[2]) {
    const sign = m[2].startsWith("-") ? -1 : 1;
    const minutes = Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(3, 5));
    ms += sign * minutes * 60_000;
  }
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : -1);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

export interface BingSiteEntry {
  url: string;
  verified: boolean;
}

export function parseUserSites(d: unknown): BingSiteEntry[] {
  return list(d)
    .map((s) => ({ url: str(s.Url), verified: s.IsVerified === true }))
    .filter((s) => s.url);
}

/**
 * Site Bing qui correspond au domaine suivi (sans « www. », sans protocole). À égalité : vérifié d'abord, puis https, puis
 * l'adresse la plus courte (la racine plutôt qu'un sous-dossier). Null si aucun ne correspond.
 */
export function matchBingSite(sites: BingSiteEntry[], domain: string): string | null {
  const host = normalizeHost(domain);
  if (!host) return null;
  const candidates = sites.filter((s) => normalizeHost(s.url) === host);
  if (candidates.length === 0) return null;
  const score = (s: BingSiteEntry) => (s.verified ? 0 : 100) + (s.url.startsWith("https://") ? 0 : 10) + s.url.length / 1000;
  return [...candidates].sort((a, b) => score(a) - score(b))[0].url;
}

export interface BingTrafficRow {
  date: string;
  clicks: number;
  impressions: number;
}

/** GetRankAndTrafficStats : une ligne par jour ; un même jour reçu deux fois est additionné. */
export function parseTraffic(d: unknown): BingTrafficRow[] {
  const byDate = new Map<string, BingTrafficRow>();
  for (const r of list(d)) {
    const date = parseBingDate(r.Date);
    if (!date) continue;
    const prev = byDate.get(date) ?? { date, clicks: 0, impressions: 0 };
    byDate.set(date, { date, clicks: prev.clicks + int(r.Clicks), impressions: prev.impressions + int(r.Impressions) });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface BingStatRow {
  date: string;
  key: string;
  clicks: number;
  impressions: number;
  avgClickPosition: number;
  avgImpressionPosition: number;
}

/** GetQueryStats / GetPageStats (même forme ; pour les pages, « Query » porte l'adresse). Doublons (date, clé) additionnés. */
export function parseStats(d: unknown): BingStatRow[] {
  const byKey = new Map<string, BingStatRow>();
  for (const r of list(d)) {
    const date = parseBingDate(r.Date);
    const key = str(r.Query).trim();
    if (!date || !key) continue;
    const id = `${date}\u0000${key}`;
    const prev = byKey.get(id);
    const row: BingStatRow = {
      date,
      key,
      clicks: int(r.Clicks),
      impressions: int(r.Impressions),
      avgClickPosition: num(r.AvgClickPosition),
      avgImpressionPosition: num(r.AvgImpressionPosition),
    };
    if (!prev) byKey.set(id, row);
    else {
      const imp = prev.impressions + row.impressions;
      byKey.set(id, {
        ...prev,
        clicks: prev.clicks + row.clicks,
        impressions: imp,
        avgImpressionPosition: imp > 0 ? (prev.avgImpressionPosition * prev.impressions + row.avgImpressionPosition * row.impressions) / imp : prev.avgImpressionPosition,
      });
    }
  }
  return [...byKey.values()];
}

const CRAWL_FIELDS = {
  crawledPages: "CrawledPages",
  crawlErrors: "CrawlErrors",
  inIndex: "InIndex",
  inLinks: "InLinks",
  code2xx: "Code2xx",
  code301: "Code301",
  code302: "Code302",
  code4xx: "Code4xx",
  code5xx: "Code5xx",
  blockedByRobotsTxt: "BlockedByRobotsTxt",
  dnsFailures: "DnsFailures",
  connectionTimeout: "ConnectionTimeout",
  containsMalware: "ContainsMalware",
  allOtherCodes: "AllOtherCodes",
} as const satisfies Record<Exclude<keyof BingCrawlDayDto, "date">, string>;

/** GetCrawlStats : une ligne par jour (6 derniers mois). Un même jour reçu deux fois : la dernière ligne l'emporte. */
export function parseCrawl(d: unknown): BingCrawlDayDto[] {
  const byDate = new Map<string, BingCrawlDayDto>();
  for (const r of list(d)) {
    const date = parseBingDate(r.Date);
    if (!date) continue;
    const row = { date } as BingCrawlDayDto;
    for (const [k, api] of Object.entries(CRAWL_FIELDS)) (row as unknown as Record<string, number | string>)[k] = int(r[api]);
    byDate.set(date, row);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface BingIssueRow {
  url: string;
  httpCode: number;
  issues: number;
  inLinks: number;
}

export function parseIssues(d: unknown): BingIssueRow[] {
  return list(d)
    .map((r) => ({ url: str(r.Url), httpCode: int(r.HttpCode), issues: int(r.Issues), inLinks: int(r.InLinks) }))
    .filter((r) => r.url);
}

/** Drapeaux CrawlIssues de Bing (combinables) et leur libellé. */
export const CRAWL_ISSUE_FLAGS: ReadonlyArray<{ bit: number; label: string; severity: "urgent" | "important" | "conseil" }> = [
  { bit: 1, label: "Redirection permanente (301)", severity: "conseil" },
  { bit: 2, label: "Redirection temporaire (302)", severity: "conseil" },
  { bit: 4, label: "Page introuvable ou refusée (4xx)", severity: "important" },
  { bit: 8, label: "Erreur du serveur (5xx)", severity: "urgent" },
  { bit: 16, label: "Bloquée par robots.txt", severity: "conseil" },
  { bit: 32, label: "Logiciel malveillant détecté", severity: "urgent" },
  { bit: 64, label: "Page importante bloquée par robots.txt", severity: "urgent" },
  { bit: 128, label: "Erreur DNS", severity: "urgent" },
  { bit: 256, label: "Délai de réponse dépassé", severity: "urgent" },
];

export function decodeIssues(issues: number): string[] {
  const labels = CRAWL_ISSUE_FLAGS.filter((f) => (issues & f.bit) !== 0).map((f) => f.label);
  const known = CRAWL_ISSUE_FLAGS.reduce((acc, f) => acc | f.bit, 0);
  if ((issues & ~known) !== 0) labels.push("Autre problème signalé par Bing");
  return labels;
}

export function parseFeeds(d: unknown): BingFeedDto[] {
  return list(d)
    .map((f) => ({
      url: str(f.Url),
      type: str(f.Type) || "Sitemap",
      status: str(f.Status),
      urlCount: int(f.UrlCount),
      submitted: parseBingDate(f.Submitted),
      lastCrawled: parseBingDate(f.LastCrawled),
    }))
    .filter((f) => f.url);
}

export function parseQuota(d: unknown): { daily: number | null; monthly: number | null } {
  const q = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
  return { daily: typeof q.DailyQuota === "number" ? q.DailyQuota : null, monthly: typeof q.MonthlyQuota === "number" ? q.MonthlyQuota : null };
}

// ─────────────────────────────────────────────────────────────
// Agrégats d'une période
// ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export const BING_PERIODS = [7, 28, 90, 180] as const;
export type BingPeriodDays = (typeof BING_PERIODS)[number];
export const DEFAULT_BING_PERIOD: BingPeriodDays = 28;

export function parseBingPeriod(raw: string | string[] | undefined): BingPeriodDays {
  const v = Number(Array.isArray(raw) ? raw[0] : raw);
  return (BING_PERIODS as readonly number[]).includes(v) ? (v as BingPeriodDays) : DEFAULT_BING_PERIOD;
}

/** Période de `days` jours finissant au dernier jour connu, et la période précédente de même longueur. */
export function bingWindow(latest: string, days: number) {
  const to = latest;
  const from = addDays(to, -(days - 1));
  return { current: { from, to }, previous: { from: addDays(from, -days), to: addDays(from, -1) } };
}

export function totalsOf(rows: { clicks: number; impressions: number }[]): BingTotals {
  const clicks = rows.reduce((a, r) => a + r.clicks, 0);
  const impressions = rows.reduce((a, r) => a + r.impressions, 0);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : null };
}

/** Somme par clé (requête ou page) des relevés d'une période ; position moyenne pondérée par les impressions. Triée par clics puis impressions. */
export function aggregateStats(rows: BingStatRow[]): BingRowStat[] {
  const acc = new Map<string, { clicks: number; impressions: number; posWeight: number; posImp: number }>();
  for (const r of rows) {
    const a = acc.get(r.key) ?? { clicks: 0, impressions: 0, posWeight: 0, posImp: 0 };
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    if (r.avgImpressionPosition > 0 && r.impressions > 0) {
      a.posWeight += r.avgImpressionPosition * r.impressions;
      a.posImp += r.impressions;
    }
    acc.set(r.key, a);
  }
  return [...acc.entries()]
    .map(([key, a]) => ({ key, clicks: a.clicks, impressions: a.impressions, ctr: a.impressions > 0 ? a.clicks / a.impressions : null, position: a.posImp > 0 ? a.posWeight / a.posImp : null }))
    .sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions || x.key.localeCompare(y.key));
}

export function relativeChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return (current - previous) / previous;
}

// ─────────────────────────────────────────────────────────────
// Conseils d'optimisation pour Bing
// ─────────────────────────────────────────────────────────────

export interface BingAdviceInput {
  siteId: string;
  domain: string;
  feeds: BingFeedDto[];
  indexNowConfigured: boolean;
  /** Jours d'exploration, du plus ancien au plus récent. */
  crawl: BingCrawlDayDto[];
  issues: BingIssueRow[];
  totals: BingTotals;
  queries: BingRowStat[];
  /** Clics Google sur la même période (null : Search Console non reliée ou sans donnée). */
  googleClicks: number | null;
}

const LEVEL_ORDER = { urgent: 0, important: 1, conseil: 2 } as const;
const sumLast = (crawl: BingCrawlDayDto[], days: number, k: keyof Omit<BingCrawlDayDto, "date">) => crawl.slice(-days).reduce((a, d) => a + d[k], 0);

export function bingAdvice(input: BingAdviceInput): BingAdvice[] {
  const out: BingAdvice[] = [];
  const robotsHref = `/seo/${encodeURIComponent(input.siteId)}/robots`;
  const auditHref = `/seo/${encodeURIComponent(input.siteId)}/audit`;

  // Sitemaps
  if (input.feeds.length === 0) {
    out.push({
      id: "no-sitemap",
      level: "important",
      title: "Aucun sitemap déclaré à Bing",
      detail: `Dans Bing Webmaster Tools → Sitemaps, soumettez l'adresse du sitemap (souvent https://${input.domain}/sitemap.xml) : Bing découvre ainsi toutes vos pages, même celles peu liées.`,
    });
  } else {
    const broken = input.feeds.filter((f) => f.status && !/^success$/i.test(f.status));
    if (broken.length > 0) {
      out.push({
        id: "sitemap-error",
        level: "important",
        title: `${broken.length} sitemap${broken.length > 1 ? "s" : ""} en erreur chez Bing`,
        detail: `Bing n'a pas pu lire : ${broken.map((f) => `${f.url} (${f.status})`).join(", ")}. Ouvrez l'adresse dans un navigateur pour vérifier qu'elle répond, puis soumettez-la à nouveau.`,
      });
    }
  }

  // IndexNow : le moyen recommandé par Bing pour signaler une page nouvelle ou modifiée en quelques minutes.
  if (!input.indexNowConfigured) {
    out.push({
      id: "indexnow",
      level: "important",
      title: "IndexNow n'est pas activé",
      detail: "IndexNow prévient Bing dès qu'une page est publiée ou modifiée, sans attendre son passage. Générez la clé, déposez le fichier à la racine du site, puis envoyez vos pages.",
      href: robotsHref,
      hrefLabel: "Configurer IndexNow",
    });
  }

  // Santé de l'exploration (7 derniers jours connus)
  const recent = (k: keyof Omit<BingCrawlDayDto, "date">) => sumLast(input.crawl, 7, k);
  if (input.crawl.length > 0) {
    if (recent("containsMalware") > 0) {
      out.push({ id: "malware", level: "urgent", title: "Bing a détecté un logiciel malveillant", detail: "Bing peut avertir ou retirer le site de ses résultats. Vérifiez le site (fichiers modifiés, scripts injectés) et demandez un réexamen dans Bing Webmaster Tools." });
    }
    if (recent("code5xx") > 0) {
      out.push({ id: "5xx", level: "urgent", title: `${recent("code5xx")} erreur(s) serveur (5xx) vues par Bingbot cette semaine`, detail: "Le serveur a répondu en erreur à Bing. Des erreurs répétées font ralentir l'exploration et peuvent retirer des pages de l'index.", href: auditHref, hrefLabel: "Lancer un audit" });
    }
    const network = recent("dnsFailures") + recent("connectionTimeout");
    if (network > 0) {
      out.push({ id: "network", level: "urgent", title: `${network} échec(s) de connexion de Bingbot cette semaine`, detail: "Erreurs DNS ou délais dépassés : Bing n'arrive pas toujours à joindre le site. Vérifiez l'hébergement et qu'aucun pare-feu ne bloque Bingbot." });
    }
    if (recent("code4xx") > 0) {
      out.push({ id: "4xx", level: "important", title: `${recent("code4xx")} page(s) introuvable(s) (4xx) vues par Bingbot cette semaine`, detail: "Corrigez les liens qui mènent à ces pages, ou redirigez-les (301) vers la page qui les remplace ; la liste des adresses est plus bas." });
    }
    // Les adresses bloquées sont un état (les mêmes chaque jour) : on lit le dernier relevé, sans additionner les jours.
    const blocked = input.crawl.at(-1)!.blockedByRobotsTxt;
    if (blocked > 0) {
      out.push({ id: "robots", level: "conseil", title: `${blocked} adresse(s) bloquée(s) par robots.txt`, detail: "Normal pour l'administration ou les recherches internes ; à corriger si des pages utiles sont concernées." });
    }
    // Pages dans l'index : baisse de plus de 20 % sur ~30 jours.
    const last = input.crawl.at(-1)!;
    const monthAgo = input.crawl.find((d) => d.date >= addDays(last.date, -30));
    if (monthAgo && monthAgo.inIndex >= 10 && last.inIndex < monthAgo.inIndex * 0.8) {
      out.push({
        id: "index-drop",
        level: "important",
        title: `Pages dans l'index Bing : ${monthAgo.inIndex} → ${last.inIndex} en un mois`,
        detail: "Bing a retiré des pages de son index. Cherchez une cause récente : pages supprimées, balise noindex, contenu dupliqué ou erreurs serveur.",
      });
    }
    if (last.inIndex > 0 && input.totals.impressions === 0) {
      out.push({ id: "no-impression", level: "conseil", title: "Des pages indexées mais aucune impression", detail: "Bing connaît le site mais ne l'affiche pour aucune recherche sur la période : travaillez les titres et les contenus autour des requêtes visées." });
    }
  }

  const importantBlocked = input.issues.filter((i) => (i.issues & 64) !== 0).length;
  if (importantBlocked > 0) {
    out.push({ id: "important-blocked", level: "urgent", title: `${importantBlocked} page(s) importante(s) bloquée(s) par robots.txt`, detail: "Bing juge ces pages importantes mais robots.txt lui en interdit l'accès : retirez la règle qui les bloque." });
  }

  // Requêtes à portée : déjà vues par Bing, entre la 4e et la 15e place.
  const striking = input.queries.filter((q) => q.impressions >= 20 && q.position !== null && q.position >= 4 && q.position <= 15).slice(0, 5);
  if (striking.length > 0) {
    out.push({
      id: "striking",
      level: "conseil",
      title: `${striking.length} requête(s) proche(s) du haut de Bing`,
      detail: `Classées entre la 4e et la 15e place : ${striking.map((q) => `« ${q.key} » (${q.position!.toFixed(1)})`).join(", ")}. Enrichir la page qui répond à ces recherches peut la faire monter.`,
    });
  }
  // Bien classées mais peu cliquées : titre ou extrait à revoir.
  const lowCtr = input.queries.filter((q) => q.impressions >= 100 && q.position !== null && q.position <= 5 && q.ctr !== null && q.ctr < 0.02).slice(0, 5);
  if (lowCtr.length > 0) {
    out.push({
      id: "low-ctr",
      level: "conseil",
      title: `${lowCtr.length} requête(s) bien placée(s) mais peu cliquée(s)`,
      detail: `${lowCtr.map((q) => `« ${q.key} »`).join(", ")} : dans le top 5 de Bing avec moins de 2 % de clics. Réécrivez le titre et la description de la page pour donner envie de cliquer.`,
    });
  }

  if (input.googleClicks !== null && input.googleClicks >= 50) {
    const share = input.totals.clicks / input.googleClicks;
    if (share < 0.05) {
      out.push({
        id: "bing-share",
        level: "conseil",
        title: `Bing apporte ${input.totals.clicks} clic(s) pour ${input.googleClicks} sur Google`,
        detail: "Bing (qui alimente aussi Copilot) reste une source de visites peu exploitée : sitemap, IndexNow et pages sans erreur sont les leviers les plus rapides.",
      });
    }
  }

  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

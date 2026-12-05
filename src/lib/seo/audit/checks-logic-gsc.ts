/**
 * Contrôle « pages connues de Google mais introuvables par l'exploration » : rapprochement entre les adresses qui ont des
 * impressions dans Search Console (gsc-impact.ts, 28 derniers jours) et les adresses de l'audit (url et finalUrl, toutes pages
 * confondues). Une adresse de Search Console absente de l'audit, dans la portée du site et qui n'est pas un fichier évident
 * (PDF, image, feuille de style, script…), est « connue de Google mais non explorée ».
 * Le contrôle respecte ce que l'utilisateur a choisi d'explorer (`SiteAudit.settingsSnapshot`) : muet si la source « site » est
 * désactivée (exploration par liste d'adresses seule), adresses refusées par les règles d'inclusion / d'exclusion écartées (mêmes
 * règles que le robot), paramètres à supprimer retirés avant le rapprochement (même normaliseur que le robot), et muet si les
 * données Search Console sont périmées par rapport à la fin de l'audit, ou plus récentes que la fin de l'audit (réévaluation
 * d'un ancien audit : une page apparue depuis n'est pas « non explorée »).
 * Fonction pure (`computeGscUnseen`) + chargeur (`loadGscUnseen`), sans appel réseau.
 */
import { prisma } from "@/lib/db";
import { compileUrlRules, createScopeMatcher, createUrlNormalizer } from "./crawl-url";
import { gscUrlKey, loadGscPageMetrics, type GscPageMetrics } from "./gsc-impact";
import type { GscUnseen } from "./checks-logic-types";
import { DEFAULT_AUDIT_SETTINGS } from "./types-settings";

/** Réglages d'exploration utiles au contrôle (extraits de SiteAudit.settingsSnapshot). */
export type GscCrawlSettings = { sourceSite: boolean; includeRules: string[]; excludeRules: string[]; stripParams: string[] };

const stringList = (v: unknown, fallback: string[]): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [...fallback]);

/**
 * Lecture tolérante du snapshot : JSON illisible, clés absentes ou de mauvais type = valeurs par défaut du robot
 * (source « site » active, aucune règle, aucun paramètre retiré). Ne lève jamais.
 */
export function parseGscCrawlSettings(raw: string | null | undefined): GscCrawlSettings {
  const d = DEFAULT_AUDIT_SETTINGS;
  let o: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? "");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) o = parsed as Record<string, unknown>;
  } catch {
    // snapshot illisible : valeurs par défaut.
  }
  return {
    sourceSite: o.sourceSite === false ? false : d.sourceSite,
    includeRules: stringList(o.includeRules, d.includeRules),
    excludeRules: stringList(o.excludeRules, d.excludeRules),
    stripParams: stringList(o.stripParams, d.stripParams),
  };
}

/**
 * Vrai si le dernier jour des données Search Console (`windowEnd`, AAAA-MM-JJ) est postérieur au jour (UTC) de la fin de l'audit :
 * une page apparue après l'audit n'est alors pas « connue de Google mais non explorée ». Sans fenêtre ou sans date de
 * référence (null / absente / invalide) : faux, le comportement est inchangé.
 */
export function gscDataNewerThanAudit(windowEnd: string | null | undefined, referenceDate: Date | null | undefined): boolean {
  if (!windowEnd || !referenceDate || Number.isNaN(referenceDate.getTime())) return false;
  return windowEnd > referenceDate.toISOString().slice(0, 10);
}

/** Nombre maximal d'adresses détaillées. */
export const GSC_UNSEEN_MAX_URLS = 50;

/** Extensions de fichiers évidents (même liste que src/lib/seo/speed/pages.ts, non exportée). */
const NON_HTML_EXTENSION =
  /\.(?:pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|css|js|mjs|json|xml|txt|csv|zip|gz|tgz|rar|7z|tar|docx?|xlsx?|pptx?|mp3|mp4|webm|avi|mov|wav|woff2?|ttf|otf|eot|map|rss|atom)$/i;

function isObviousFile(url: string): boolean {
  try {
    return NON_HTML_EXTENSION.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * Adresses de Search Console (impressions > 0) dont la clé `gscUrlKey` n'est pas dans `auditKeys`, dans la portée, hors fichiers ;
 * triées par impressions décroissantes (puis adresse croissante), 50 au plus. null si les données sont absentes, périmées ou si rien ne manque.
 * `crawl` (facultatif ; absent = aucune règle, aucun paramètre retiré, source « site » active) : sourceSite faux = null ; chaque adresse Search
 * Console est normalisée comme le fait le robot (paramètres retirés), écartée si les règles d'inclusion / d'exclusion la refusent, puis
 * rapprochée par clé ; les adresses qui n'en font plus qu'une après normalisation sont additionnées.
 */
export function computeGscUnseen(
  metrics: GscPageMetrics,
  auditKeys: ReadonlySet<string>,
  inScope: (url: string) => boolean,
  crawl?: Partial<GscCrawlSettings>,
  referenceDate?: Date | null,
): GscUnseen | null {
  if (!metrics.hasData || metrics.stale) return null;
  if (gscDataNewerThanAudit(metrics.windowEnd, referenceDate)) return null;
  if (crawl?.sourceSite === false) return null;
  const normalize = createUrlNormalizer({ stripParams: crawl?.stripParams ?? [] });
  const rulesAllow = compileUrlRules(crawl?.includeRules ?? [], crawl?.excludeRules ?? []);
  const merged = new Map<string, { url: string; impressions: number; clicks: number; best: number }>();
  for (const [key, m] of metrics.byKey) {
    if (m.impressions <= 0) continue;
    const raw = metrics.urlByKey.get(key);
    if (!raw) continue;
    const url = normalize(raw);
    if (!url) continue;
    const k = gscUrlKey(url);
    if (!k) continue;
    const cur = merged.get(k);
    if (!cur) merged.set(k, { url, impressions: m.impressions, clicks: m.clicks, best: m.impressions });
    else {
      cur.impressions += m.impressions;
      cur.clicks += m.clicks;
      if (m.impressions > cur.best || (m.impressions === cur.best && url < cur.url)) {
        cur.best = m.impressions;
        cur.url = url;
      }
    }
  }
  const unseen: { url: string; impressions: number; clicks: number }[] = [];
  for (const [k, v] of merged) {
    if (auditKeys.has(k) || !inScope(v.url) || !rulesAllow(v.url) || isObviousFile(v.url)) continue;
    unseen.push({ url: v.url, impressions: v.impressions, clicks: v.clicks });
  }
  if (unseen.length === 0) return null;
  unseen.sort((a, b) => b.impressions - a.impressions || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  return { count: unseen.length, windowStart: metrics.windowStart, windowEnd: metrics.windowEnd, urls: unseen.slice(0, GSC_UNSEEN_MAX_URLS) };
}

/** Clés `gscUrlKey` de toutes les adresses de l'audit (url et finalUrl), lues par curseur. */
export async function loadAuditUrlKeys(auditId: string, batchSize = 2000): Promise<Set<string>> {
  const keys = new Set<string>();
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({ where: { auditId, id: { gt: cursor } }, orderBy: { id: "asc" }, take: batchSize, select: { id: true, url: true, finalUrl: true } });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) {
      const a = gscUrlKey(r.url);
      if (a) keys.add(a);
      const b = r.finalUrl ? gscUrlKey(r.finalUrl) : "";
      if (b) keys.add(b);
    }
  }
  return keys;
}

/**
 * Données du contrôle : null sans données Search Console (ou périmées par rapport à `referenceDate`, fin de l'audit), sans site,
 * sans la source « site » dans les réglages de l'audit, ou sans adresse manquante.
 */
export async function loadGscUnseen(siteId: string, auditId: string, referenceDate?: Date | null): Promise<GscUnseen | null> {
  const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { settingsSnapshot: true } });
  const crawl = parseGscCrawlSettings(audit?.settingsSnapshot);
  if (!crawl.sourceSite) return null;
  const metrics = await loadGscPageMetrics(siteId, { referenceDate });
  if (!metrics.hasData || metrics.stale || gscDataNewerThanAudit(metrics.windowEnd, referenceDate)) return null;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, scope: true, scopeValue: true } });
  if (!site) return null;
  const matcher = createScopeMatcher(site);
  return computeGscUnseen(metrics, await loadAuditUrlKeys(auditId), matcher.inScope, crawl, referenceDate);
}

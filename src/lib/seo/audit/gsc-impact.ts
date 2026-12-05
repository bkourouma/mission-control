/**
 * Impact Search Console des pages d'un audit : impressions et clics des 28 derniers jours disponibles (table GscPageDay).
 *
 * Rapprochement d'URL robuste (`gscUrlKey`) : protocole, « www. », barre finale, fragment, casse de l'hôte et port par défaut
 * ignorés ; chemin (casse comprise) et paramètres conservés (deux paramètres différents = deux pages différentes).
 * Fenêtre : 28 jours qui se terminent au DERNIER jour présent en base pour le site (Search Console a deux à trois jours de
 * retard : finir « aujourd'hui » ferait perdre ces jours). Aucun appel réseau : lecture de la base seulement.
 */
import { Prisma } from "@/generated/prisma/client";

/** Taille de la fenêtre, en jours (jour de fin compris). */
export const GSC_IMPACT_WINDOW_DAYS = 28;

export type GscMetrics = { impressions: number; clicks: number };

export type GscPageMetrics = {
  /** Vrai si le site a au moins une ligne GscPageDay (sinon : pas de tri par impact, pas de contrôle Search Console). */
  hasData: boolean;
  /** Premier et dernier jour de la fenêtre (AAAA-MM-JJ) ; null sans données. */
  windowStart: string | null;
  windowEnd: string | null;
  /** Clé `gscUrlKey` → somme des impressions et clics de la fenêtre (les variantes d'une même page sont additionnées). */
  byKey: Map<string, GscMetrics>;
  /** Clé → une URL telle que Search Console la donne (celle qui a le plus d'impressions), pour l'affichage. */
  urlByKey: Map<string, string>;
  /**
   * Vrai si le site a des données mais que son dernier jour est trop ancien par rapport à la date de référence (fin de
   * l'audit) : plus de GSC_STALE_AFTER_DAYS jours. Dans ce cas `hasData` est FAUX et les cartes sont vides (aucun impact,
   * aucun tri par impact, contrôle Search Console muet) ; `lastDay` permet d'afficher « Données trop anciennes ».
   */
  stale: boolean;
  /** Dernier jour présent en base pour le site (AAAA-MM-JJ), qu'il soit récent ou périmé ; null sans aucune donnée. */
  lastDay: string | null;
};

/** Au-delà de ce nombre de jours entre le dernier jour Search Console et la date de référence, les données sont périmées. */
export const GSC_STALE_AFTER_DAYS = 10;

/** Vrai si `lastDay` (AAAA-MM-JJ) a strictement plus de GSC_STALE_AFTER_DAYS jours de retard sur `reference` (UTC). */
export function isGscStale(lastDay: string, reference: Date | null | undefined): boolean {
  if (!reference || !Number.isFinite(reference.getTime())) return false;
  const last = Date.parse(`${lastDay}T00:00:00Z`);
  if (!Number.isFinite(last)) return false;
  const ref = Date.parse(`${reference.toISOString().slice(0, 10)}T00:00:00Z`);
  return (ref - last) / 86_400_000 > GSC_STALE_AFTER_DAYS;
}

/**
 * Clé de rapprochement d'une URL : « hôte sans www, en minuscules » + chemin sans barre finale (« / » pour la racine, gardé
 * vide) + requête. Chaîne vide si l'adresse n'est pas une URL http(s) exploitable.
 * Exemples : « https://www.Exemple.com/a/ » et « http://exemple.com/a#x » donnent tous deux « exemple.com/a ».
 */
export function gscUrlKey(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host) return "";
  const path = url.pathname.replace(/\/+$/, "");
  return `${host}${path}${url.search}`;
}

/** Jour AAAA-MM-JJ décalé de `days` jours (UTC) ; la chaîne d'entrée est supposée valide. */
export function shiftDay(day: string, days: number): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** Agrège des lignes (page, impressions, clics) par clé ; fonction pure (lignes sans clé ignorées). */
export function aggregateGscRows(rows: Iterable<{ page: string; impressions: number; clicks: number }>): { byKey: Map<string, GscMetrics>; urlByKey: Map<string, string> } {
  const byKey = new Map<string, GscMetrics>();
  const urlByKey = new Map<string, string>();
  const best = new Map<string, number>();
  for (const r of rows) {
    const key = gscUrlKey(r.page);
    if (!key) continue;
    const impressions = Number.isFinite(r.impressions) ? Number(r.impressions) : 0;
    const clicks = Number.isFinite(r.clicks) ? Number(r.clicks) : 0;
    const cur = byKey.get(key);
    if (cur) {
      cur.impressions += impressions;
      cur.clicks += clicks;
    } else byKey.set(key, { impressions, clicks });
    if (impressions > (best.get(key) ?? -1)) {
      best.set(key, impressions);
      urlByKey.set(key, r.page);
    }
  }
  return { byKey, urlByKey };
}

const EMPTY: GscPageMetrics = { hasData: false, windowStart: null, windowEnd: null, byKey: new Map(), urlByKey: new Map(), stale: false, lastDay: null };

/**
 * Impressions et clics par page sur les 28 derniers jours disponibles du site. Deux requêtes : le dernier jour, puis un
 * agrégat SQL par page (borné par le nombre de pages connues de Search Console). Sans données : `hasData` faux, cartes vides.
 * `referenceDate` (fin de l'audit, sinon son début) : si le dernier jour en base a plus de GSC_STALE_AFTER_DAYS jours de retard,
 * les données sont déclarées périmées (`stale`, `hasData` faux, aucun agrégat lancé). Sans date de référence : jamais périmées.
 * Coûteux (agrégat sur 28 jours) : l'appelant le charge UNE fois par requête ou par export et le transmet.
 */
export async function loadGscPageMetrics(siteId: string, opts: { referenceDate?: Date | null } = {}): Promise<GscPageMetrics> {
  const { prisma } = await import("@/lib/db");
  const last = await prisma.gscPageDay.findFirst({ where: { siteId }, orderBy: { date: "desc" }, select: { date: true } });
  if (!last) return { ...EMPTY, byKey: new Map(), urlByKey: new Map() };
  if (isGscStale(last.date, opts.referenceDate)) return { ...EMPTY, byKey: new Map(), urlByKey: new Map(), stale: true, lastDay: last.date };
  const windowEnd = last.date;
  const windowStart = shiftDay(windowEnd, -(GSC_IMPACT_WINDOW_DAYS - 1));
  const rows = await prisma.$queryRaw<{ page: string; impressions: bigint | number | null; clicks: bigint | number | null }[]>(Prisma.sql`
    SELECT "page" AS page, SUM("impressions") AS impressions, SUM("clicks") AS clicks
    FROM "GscPageDay"
    WHERE "siteId" = ${siteId} AND "date" >= ${windowStart} AND "date" <= ${windowEnd}
    GROUP BY "page"
  `);
  const { byKey, urlByKey } = aggregateGscRows(rows.map((r) => ({ page: r.page, impressions: Number(r.impressions ?? 0), clicks: Number(r.clicks ?? 0) })));
  return { hasData: true, windowStart, windowEnd, byKey, urlByKey, stale: false, lastDay: windowEnd };
}

/**
 * Métriques d'une page d'audit : on cherche d'abord l'adresse explorée, puis l'adresse finale (après redirection). Null si
 * aucune des deux n'est connue de Search Console (« 0 » serait trompeur : la page peut simplement être absente des données).
 */
export function metricsForPage(page: { url: string; finalUrl?: string | null }, byKey: ReadonlyMap<string, GscMetrics>): GscMetrics | null {
  const k1 = gscUrlKey(page.url);
  const m1 = k1 ? byKey.get(k1) : undefined;
  if (m1) return m1;
  const k2 = page.finalUrl ? gscUrlKey(page.finalUrl) : "";
  return (k2 ? byKey.get(k2) : undefined) ?? null;
}

/** Date de référence de la péremption pour un audit : fin, sinon début, sinon mise en file. */
export function auditReferenceDate(a: { finishedAt?: Date | null; startedAt?: Date | null; queuedAt?: Date | null }): Date | null {
  return a.finishedAt ?? a.startedAt ?? a.queuedAt ?? null;
}

/**
 * Métriques Search Console d'un audit (péremption calculée par rapport à sa date de fin). À appeler UNE fois par export ou par
 * collecte, puis à transmettre aux lectures paginées (`gscMetrics`). Audit inconnu : métriques sans date de référence.
 */
export async function loadGscMetricsForAudit(siteId: string, auditId: string): Promise<GscPageMetrics> {
  const { prisma } = await import("@/lib/db");
  const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { finishedAt: true, startedAt: true, queuedAt: true } });
  return loadGscPageMetrics(siteId, { referenceDate: audit ? auditReferenceDate(audit) : null });
}

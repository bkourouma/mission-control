/**
 * Analyse DÉFENSIVE des réponses de l'API Backlinks de DataForSEO : aucune exception, un champ absent ou mal typé donne null,
 * un chiffre n'est jamais 0 par défaut. Chaque analyseur renvoie null si le résultat n'est pas un objet exploitable.
 *
 * ATTENTION : les formes de réponse ci-dessous sont celles de la documentation DataForSEO, À CONFIRMER au premier appel réel.
 *  - summary : result[0] = { target, rank, backlinks, referring_domains, referring_main_domains, referring_pages,
 *    referring_ips, broken_backlinks, backlinks_spam_score, first_seen, referring_links_attributes{nofollow},
 *    referring_links_countries{"FR":n}, referring_links_tld{"com":n}, referring_links_types{"anchor":n} }.
 *  - backlinks : result[0] = { total_count, items_count, items[{ url_from, url_to, domain_from, anchor, dofollow, item_type,
 *    first_seen, last_seen|prev_seen, is_new, is_lost, domain_from_rank, page_from_rank, domain_from_country,
 *    backlink_spam_score, attributes[] }] }.
 *  - referring_domains : result[0] = { total_count, items[{ domain, rank, backlinks, referring_pages, first_seen, lost_date,
 *    backlinks_spam_score, country, referring_links_countries }] }.
 *  - anchors : result[0] = { total_count, items[{ anchor, backlinks, referring_domains, first_seen, rank, backlinks_spam_score }] }.
 *  - history : result[0] = { items[{ date, rank, backlinks, referring_domains, new_backlinks, lost_backlinks,
 *    new_referring_domains, lost_referring_domains }] } (un tableau de points est aussi accepté).
 *
 * Résultat VIDE (tâche réussie, `result` null ou []) : DataForSEO ne connaît aucun lien vers la cible (site récent ou sans
 * backlinks). Ce n'est pas un format inconnu : le résumé vaut alors 0 partout et les listes sont vides. Seul un résultat
 * présent mais d'une autre forme renvoie null.
 */
import type {
  AnchorItem,
  BacklinkItem,
  BacklinksList,
  BacklinksSummary,
  HistoryPoint,
  ReferringDomainItem,
} from "./backlinks-types";
import { normalizeDomain } from "./domain";
import { asArray, asRecord, num, pick, str } from "./util";

const TOP_ENTRIES = 10;

/** Tâche réussie sans résultat (`result` null, [] ou [null]) : la cible est absente de l'index des backlinks. */
export function isEmptyBacklinksResult(result: unknown): boolean {
  return result === null || result === undefined;
}

/** « 2023-05-20 14:43:06 +00:00 » ou ISO → « 2023-05-20T14:43:06Z » (UTC) ; illisible → null. */
export function parseBacklinksDate(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i.exec(s.trim());
  if (!m) return null;
  const time = m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : "00:00:00";
  let zone = (m[3] ?? "Z").toUpperCase();
  if (zone !== "Z") {
    const digits = zone.replace(":", "");
    zone = digits.length === 3 ? `${digits}:00` : `${digits.slice(0, 3)}:${digits.slice(3)}`;
  }
  const t = Date.parse(`${m[1]}T${time}${zone}`);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Dictionnaire { clé: nombre } → 10 premières entrées au plus, tri décroissant, clés transformées. */
function topCounts(value: unknown, mapKey: (k: string) => string): Record<string, number> {
  const rec = asRecord(value);
  if (!rec) return {};
  const merged = new Map<string, number>();
  for (const [k, v] of Object.entries(rec)) {
    const n = num(v);
    const key = mapKey(k.trim());
    if (n === null || !key) continue;
    merged.set(key, (merged.get(key) ?? 0) + n);
  }
  const sorted = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_ENTRIES);
  return Object.fromEntries(sorted);
}

/** Clé la plus fréquente d'un dictionnaire { pays: nombre }, en majuscules ; null s'il est vide ou illisible. */
function topKey(value: unknown): string | null {
  const first = Object.keys(topCounts(value, (k) => k.toUpperCase()))[0];
  return first ?? null;
}

function upperCode(value: unknown): string | null {
  const s = str(value);
  return s ? s.trim().toUpperCase() : null;
}

/** Éléments + total : total = total_count s'il est numérique, sinon le nombre d'éléments, jamais moins que les éléments reçus. */
function readList<T>(result: unknown, mapItem: (raw: Record<string, unknown>) => T | null): BacklinksList<T> | null {
  if (isEmptyBacklinksResult(result)) return { total: 0, items: [] };
  const root = asRecord(result);
  if (!root) return null;
  const items: T[] = [];
  for (const raw of asArray(root.items)) {
    const rec = asRecord(raw);
    if (!rec) continue;
    const item = mapItem(rec);
    if (item !== null) items.push(item);
  }
  const declared = num(root.total_count);
  return { total: Math.max(items.length, declared !== null && declared >= 0 ? declared : 0), items };
}

/** Résumé d'une cible absente de l'index : aucun lien connu (0), rang et dates inconnus. */
function emptySummary(target: string): BacklinksSummary {
  return {
    target: normalizeDomain(target),
    rank: null,
    backlinks: 0,
    referringDomains: 0,
    referringMainDomains: 0,
    referringPages: 0,
    referringIps: 0,
    nofollowBacklinks: 0,
    dofollowBacklinks: 0,
    brokenBacklinks: 0,
    spamScore: null,
    firstSeen: null,
    countries: {},
    tlds: {},
    linkTypes: {},
  };
}

export function parseBacklinksSummary(result: unknown, target: string): BacklinksSummary | null {
  if (isEmptyBacklinksResult(result)) return emptySummary(target);
  const r = asRecord(result);
  if (!r) return null;
  const backlinks = num(r.backlinks);
  const nofollow = num(pick(r, "referring_links_attributes", "nofollow"));
  return {
    target: normalizeDomain(target) || normalizeDomain(str(r.target)),
    rank: num(r.rank),
    backlinks,
    referringDomains: num(r.referring_domains),
    referringMainDomains: num(r.referring_main_domains),
    referringPages: num(r.referring_pages),
    referringIps: num(r.referring_ips),
    nofollowBacklinks: nofollow,
    dofollowBacklinks: backlinks !== null && nofollow !== null ? Math.max(0, backlinks - nofollow) : null,
    brokenBacklinks: num(r.broken_backlinks),
    spamScore: num(r.backlinks_spam_score),
    firstSeen: parseBacklinksDate(r.first_seen),
    countries: topCounts(r.referring_links_countries, (k) => k.toUpperCase()),
    tlds: topCounts(r.referring_links_tld, (k) => k.toLowerCase()),
    linkTypes: topCounts(r.referring_links_types, (k) => k),
  };
}

export function parseReferringDomains(result: unknown): BacklinksList<ReferringDomainItem> | null {
  return readList(result, (it) => {
    const domain = normalizeDomain(str(it.domain));
    if (!domain) return null;
    return {
      domain,
      rank: num(it.rank),
      backlinks: num(it.backlinks),
      referringPages: num(it.referring_pages),
      firstSeen: parseBacklinksDate(it.first_seen),
      lostDate: parseBacklinksDate(it.lost_date),
      country: upperCode(it.country) ?? topKey(it.referring_links_countries),
      spamScore: num(it.backlinks_spam_score),
    };
  });
}

function deriveDofollow(it: Record<string, unknown>): boolean {
  if (typeof it.dofollow === "boolean") return it.dofollow;
  if (Array.isArray(it.attributes)) {
    const attrs = it.attributes.filter((a): a is string => typeof a === "string").map((a) => a.toLowerCase());
    return !attrs.includes("nofollow") && !attrs.includes("sponsored") && !attrs.includes("ugc");
  }
  return true;
}

export function parseBacklinksList(result: unknown): BacklinksList<BacklinkItem> | null {
  return readList(result, (it) => {
    const urlFrom = str(it.url_from);
    if (!urlFrom) return null;
    const anchor = typeof it.anchor === "string" && it.anchor.trim() !== "" ? it.anchor : null;
    return {
      urlFrom,
      urlTo: str(it.url_to) ?? "",
      domainFrom: normalizeDomain(str(it.domain_from) ?? urlFrom),
      anchor,
      dofollow: deriveDofollow(it),
      itemType: str(it.item_type),
      firstSeen: parseBacklinksDate(it.first_seen),
      lastSeen: parseBacklinksDate(it.last_seen) ?? parseBacklinksDate(it.prev_seen),
      isNew: it.is_new === true,
      isLost: it.is_lost === true,
      domainFromRank: num(it.domain_from_rank),
      pageFromRank: num(it.page_from_rank),
      domainFromCountry: upperCode(it.domain_from_country),
      spamScore: num(it.backlink_spam_score),
      isBroken: typeof it.is_broken === "boolean" ? it.is_broken : null,
      urlToStatusCode: num(it.url_to_status_code),
    };
  });
}

export function parseAnchors(result: unknown): BacklinksList<AnchorItem> | null {
  return readList(result, (it) => ({
    anchor: typeof it.anchor === "string" ? it.anchor : "",
    backlinks: num(it.backlinks),
    referringDomains: num(it.referring_domains),
    firstSeen: parseBacklinksDate(it.first_seen),
    rank: num(it.rank),
    spamScore: num(it.backlinks_spam_score),
  }));
}

/** Un point d'historique isolé (utile pour reconnaître un result qui est directement un point). */
export function looksLikeHistoryPoint(value: unknown): boolean {
  const r = asRecord(value);
  return !!r && r.date !== undefined && r.items === undefined;
}

export function parseHistory(result: unknown): HistoryPoint[] | null {
  if (isEmptyBacklinksResult(result)) return [];
  const rawItems = Array.isArray(result) ? result : asRecord(result) ? asArray(asRecord(result)?.items) : null;
  if (rawItems === null) return null;
  const points: HistoryPoint[] = [];
  for (const raw of rawItems) {
    const it = asRecord(raw);
    if (!it) continue;
    const date = parseBacklinksDate(it.date)?.slice(0, 10);
    if (!date) continue;
    points.push({
      date,
      rank: num(it.rank),
      backlinks: num(it.backlinks),
      referringDomains: num(it.referring_domains),
      newBacklinks: num(it.new_backlinks),
      lostBacklinks: num(it.lost_backlinks),
      newReferringDomains: num(it.new_referring_domains),
      lostReferringDomains: num(it.lost_referring_domains),
    });
  }
  return points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

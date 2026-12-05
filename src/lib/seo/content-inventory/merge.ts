/**
 * Fusion des sources (audit, Search Console, GA4, signaux) en une ligne par page, clé = `inventoryUrlKey`.
 *
 * Doublons d'une même source (ex. « /a » et « /a/ » dans Search Console) : SOMMÉS. L'appelant fournit des faits déjà agrégés PAR URL ;
 * à la fusion, les clics et impressions sont additionnés, la position est moyennée pondérée par les impressions, `trend` est recalculé
 * et `declining` est RECALCULÉ avec `isDecliningClicks` (règle unique, src/lib/seo/gsc-decline-rule.ts). Une ligne sans doublon
 * garde ses faits tels quels. Audit : on garde la ligne indexable au code 200 de préférence.
 */
import { clicksTrend, isDecliningClicks } from "@/lib/seo/gsc-decline-rule";
import { inventoryStatus } from "./status";
import type {
  InventoryAuditFacts,
  InventoryGa4Facts,
  InventoryGscFacts,
  InventoryRow,
  InventorySignals,
  InventorySources,
} from "./types";
import { displayPath, inventoryUrlKey } from "./url-key";

type GscInput = InventoryGscFacts & { url: string };

export interface MergeInput {
  siteDomain: string;
  auditPages: readonly InventoryAuditFacts[];
  gsc: ReadonlyMap<string, GscInput> | readonly GscInput[];
  ga4: readonly (InventoryGa4Facts & { landingPage: string })[];
  striking: readonly { query: string; page: string | null }[];
  cannibal: readonly { query: string; preferredPage: string; pages: readonly { page: string }[] }[];
  sources: InventorySources;
}

function weighted(items: readonly { value: number | null; weight: number }[]): number | null {
  const valid = items.filter((i): i is { value: number; weight: number } => i.value !== null);
  if (valid.length === 0) return null;
  const total = valid.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return valid.reduce((s, i) => s + i.value, 0) / valid.length;
  return valid.reduce((s, i) => s + i.value * i.weight, 0) / total;
}

function sumGsc(list: readonly GscInput[]): InventoryGscFacts {
  if (list.length === 1) {
    const { url: _url, ...facts } = list[0];
    void _url;
    return facts;
  }
  const clicks90 = list.reduce((s, g) => s + g.clicks90, 0);
  const previousClicks90 = list.reduce((s, g) => s + g.previousClicks90, 0);
  return {
    clicks28: list.reduce((s, g) => s + g.clicks28, 0),
    impressions28: list.reduce((s, g) => s + g.impressions28, 0),
    position28: weighted(list.map((g) => ({ value: g.position28, weight: g.impressions28 }))),
    clicks90,
    impressions90: list.reduce((s, g) => s + g.impressions90, 0),
    position90: weighted(list.map((g) => ({ value: g.position90, weight: g.impressions90 }))),
    previousClicks90,
    trend: clicksTrend(clicks90, previousClicks90),
    declining: isDecliningClicks(clicks90, previousClicks90),
  };
}

function auditScore(a: InventoryAuditFacts): number {
  return (a.indexable ? 2 : 0) + (a.statusCode === 200 ? 1 : 0);
}

function pushUnique(list: string[], value: string) {
  if (!list.includes(value)) list.push(value);
}

export function mergeInventory(input: MergeInput): InventoryRow[] {
  const { siteDomain, sources } = input;
  const audit = new Map<string, InventoryAuditFacts>();
  const gscGroups = new Map<string, GscInput[]>();
  const ga4Sums = new Map<string, InventoryGa4Facts>();
  const signals = new Map<string, InventorySignals>();
  const gscUrls = new Map<string, string>();
  const ga4Paths = new Map<string, string>();

  for (const a of input.auditPages) {
    const key = inventoryUrlKey(a.url, siteDomain);
    if (!key) continue;
    const current = audit.get(key);
    if (!current || auditScore(a) > auditScore(current)) audit.set(key, a);
  }
  const gscList = input.gsc instanceof Map ? Array.from(input.gsc.values()) : (input.gsc as readonly GscInput[]);
  for (const g of gscList) {
    const key = inventoryUrlKey(g.url, siteDomain);
    if (!key) continue;
    const group = gscGroups.get(key);
    if (group) group.push(g);
    else gscGroups.set(key, [g]);
    if (!gscUrls.has(key)) gscUrls.set(key, g.url);
  }
  for (const g of input.ga4) {
    const key = inventoryUrlKey(g.landingPage, siteDomain);
    if (!key) continue;
    const prev = ga4Sums.get(key);
    ga4Sums.set(key, {
      sessions90: (prev?.sessions90 ?? 0) + g.sessions90,
      conversions90: (prev?.conversions90 ?? 0) + g.conversions90,
    });
    if (!ga4Paths.has(key)) ga4Paths.set(key, g.landingPage);
  }

  const sig = (key: string): InventorySignals => {
    let s = signals.get(key);
    if (!s) signals.set(key, (s = { strikingQueries: [], cannibalQueries: [], preferredFor: [] }));
    return s;
  };
  for (const s of input.striking) {
    const key = s.page ? inventoryUrlKey(s.page, siteDomain) : null;
    if (key) pushUnique(sig(key).strikingQueries, s.query);
  }
  for (const c of input.cannibal) {
    const preferred = inventoryUrlKey(c.preferredPage, siteDomain);
    if (preferred) pushUnique(sig(preferred).preferredFor, c.query);
    for (const p of c.pages) {
      const key = inventoryUrlKey(p.page, siteDomain);
      if (key && key !== preferred) pushUnique(sig(key).cannibalQueries, c.query);
    }
  }

  const keys = new Set<string>([...audit.keys(), ...gscGroups.keys(), ...ga4Sums.keys()]);
  const rows: InventoryRow[] = [];
  for (const key of keys) {
    const a = audit.get(key) ?? null;
    const gscGroup = gscGroups.get(key);
    const gsc = gscGroup ? sumGsc(gscGroup) : null;
    const ga4 = ga4Sums.get(key) ?? null;
    const s = signals.get(key) ?? { strikingQueries: [], cannibalQueries: [], preferredFor: [] };
    const domain = key.split("/")[0];
    const url = a?.url ?? gscUrls.get(key) ?? `https://${domain}${displayPath(ga4Paths.get(key) ?? key.slice(domain.length))}`;
    const { status, reasons } = inventoryStatus({ audit: a, gsc, signals: s }, sources);
    rows.push({ key, url, path: displayPath(url), audit: a, gsc, ga4, signals: s, status, reasons });
  }
  return rows.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : x.key < y.key ? -1 : 1));
}

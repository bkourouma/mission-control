/**
 * Liste en mémoire des domaines et des liens d'un instantané avec leur score de spam : jointure, filtre « à surveiller »,
 * recherche, tri et pagination. Module PUR.
 *
 * Utilisé quand la pagination en base ne suffit pas (le score n'est pas une colonne) : filtre `surveiller` ou tri par
 * score. L'instantané compte au plus 500 domaines et 1000 liens, donc tout tient en mémoire.
 */
import { domainKey, linkKey, type SpamScores } from "./spam-scores";
import { isSpamWatch } from "./toxicity";
import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, type BacklinkRow, type BacklinkView, type PagedResult, type ReferringDomainRow, type ReferringDomainView, type SortOrder } from "./types";

export type DomainViewSort = "rang" | "liens" | "premiere-vue" | "domaine" | "spam";
export type LinkViewSort = "rang" | "source" | "premiere-vue" | "spam";

export interface ViewQuery {
  q?: string;
  ordre?: SortOrder;
  page?: number;
  taille?: number;
  /** true = seulement les lignes dont le score de spam atteint le seuil « à surveiller ». */
  surveiller?: boolean;
}

export function withDomainScores(rows: ReferringDomainRow[], scores: SpamScores | null): ReferringDomainView[] {
  return rows.map((r) => ({ ...r, spamScore: scores?.domains.get(domainKey(r.domain)) ?? null }));
}

export function withLinkScores(rows: BacklinkRow[], scores: SpamScores | null): BacklinkView[] {
  return rows.map((r) => ({ ...r, spamScore: scores?.links.get(linkKey(r.urlFrom, r.urlTo)) ?? null }));
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Compare deux valeurs ; les inconnues (null) passent toujours en dernier, quel que soit le sens. */
function compareNullable<T extends number | string>(a: T | null, b: T | null, order: SortOrder): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const c = a < b ? -1 : a > b ? 1 : 0;
  return order === "asc" ? c : -c;
}

function paginate<T>(rows: T[], query: ViewQuery): PagedResult<T> {
  const page = clampInt(query.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const pageSize = clampInt(query.taille, PAGE_SIZE_DEFAULT, 1, PAGE_SIZE_MAX);
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
}

/** Domaines : jointure déjà faite (`withDomainScores`), puis filtre, recherche, tri et page. Tri stable (ex æquo : ordre d'arrivée). */
export function listDomainViews(rows: ReferringDomainView[], sort: DomainViewSort | undefined, query: ViewQuery): PagedResult<ReferringDomainView> {
  const q = query.q?.trim().toLowerCase();
  const order = query.ordre ?? (sort === "domaine" ? "asc" : "desc");
  const kept = rows.filter((r) => (!query.surveiller || isSpamWatch(r.spamScore)) && (!q || r.domain.toLowerCase().includes(q)));
  const indexed = kept.map((row, i) => ({ row, i }));
  indexed.sort((x, y) => {
    let c = 0;
    switch (sort ?? "rang") {
      case "rang":
        c = compareNullable(x.row.rank, y.row.rank, order);
        break;
      case "liens":
        c = order === "asc" ? x.row.backlinks - y.row.backlinks : y.row.backlinks - x.row.backlinks;
        break;
      case "premiere-vue":
        c = compareNullable(x.row.firstSeen, y.row.firstSeen, order);
        break;
      case "domaine":
        c = compareNullable(x.row.domain.toLowerCase(), y.row.domain.toLowerCase(), order);
        break;
      case "spam":
        c = compareNullable(x.row.spamScore, y.row.spamScore, order);
        break;
    }
    return c !== 0 ? c : x.i - y.i;
  });
  return paginate(
    indexed.map((x) => x.row),
    query,
  );
}

export function listLinkViews(rows: BacklinkView[], sort: LinkViewSort | undefined, query: ViewQuery & { dofollow?: "oui" | "non" | "tous" }): PagedResult<BacklinkView> {
  const q = query.q?.trim().toLowerCase();
  const order = query.ordre ?? (sort === "source" ? "asc" : "desc");
  const kept = rows.filter((r) => {
    if (query.surveiller && !isSpamWatch(r.spamScore)) return false;
    if (query.dofollow === "oui" && !r.dofollow) return false;
    if (query.dofollow === "non" && r.dofollow) return false;
    if (!q) return true;
    return r.urlFrom.toLowerCase().includes(q) || r.urlTo.toLowerCase().includes(q) || (r.anchor ?? "").toLowerCase().includes(q);
  });
  const indexed = kept.map((row, i) => ({ row, i }));
  indexed.sort((x, y) => {
    let c = 0;
    switch (sort ?? "rang") {
      case "rang":
        c = compareNullable(x.row.domainRank, y.row.domainRank, order);
        break;
      case "source":
        c = compareNullable(x.row.urlFrom.toLowerCase(), y.row.urlFrom.toLowerCase(), order);
        break;
      case "premiere-vue":
        c = compareNullable(x.row.firstSeen, y.row.firstSeen, order);
        break;
      case "spam":
        c = compareNullable(x.row.spamScore, y.row.spamScore, order);
        break;
    }
    return c !== 0 ? c : x.i - y.i;
  });
  return paginate(
    indexed.map((x) => x.row),
    query,
  );
}

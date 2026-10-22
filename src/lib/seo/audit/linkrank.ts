/**
 * LinkRank interne : PageRank itératif sur les liens internes SUIVIS d'un audit (chantier « seo-audit », lot 2).
 *
 * Hypothèses :
 * - Seuls comptent les AuditLink internes, sans nofollow, dont la cible est une page explorée (toPageId non nul).
 * - Amortissement 0,85, 20 itérations au plus, arrêt anticipé quand la somme des écarts passe sous la tolérance.
 * - Arêtes dupliquées et boucles sur soi ignorées ; une page sans lien sortant (puits) redistribue son score à parts
 *   égales ; la téléportation est uniforme.
 * - Le score brut somme à 1. Le score affiché (0 à 100) est LOGARITHMIQUE entre le minimum (0) et le maximum (100) :
 *   une échelle linéaire écraserait presque toutes les pages sous 10 et le contrôle « linkrank-very-low » les
 *   signalerait presque toutes. Si tous les scores sont égaux (ou une seule page), chaque page vaut 50.
 * - Mémoire : tableaux typés uniquement (graphe en CSR), aucune structure par nœud, pour tenir à 10 000 pages
 *   et 1 000 000 de liens.
 */
export type PageRankOptions = { damping?: number; iterations?: number; tolerance?: number };

const DEFAULT_DAMPING = 0.85;
const DEFAULT_ITERATIONS = 20;
const DEFAULT_TOLERANCE = 1e-9;
const LINK_BATCH = 10_000;
const INITIAL_LINKS = 65_536;
const PAGE_BATCH = 10_000;

/** Nombre d'arêtes (ou de pages) traitées entre deux points de reprise du calcul. */
const CHUNK = 100_000;

/** Rend la main à la boucle d'événements (les minuteurs et les E/S en attente passent avant la suite). */
export const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

type RankResult = { scores: Float64Array; iterations: number };

/**
 * Cœur du calcul, écrit en générateur : chaque `yield` est un point de reprise (au plus ~CHUNK opérations entre deux).
 * `pageRankWithStats` le consomme d'un trait (synchrone), `pageRankAsync` rend la main à la boucle d'événements à chaque point.
 */
function* rankSteps(n: number, from: Int32Array, to: Int32Array, opts: PageRankOptions): Generator<void, RankResult, void> {
  const damping = opts.damping ?? DEFAULT_DAMPING;
  const maxIter = opts.iterations ?? DEFAULT_ITERATIONS;
  const tolerance = opts.tolerance ?? DEFAULT_TOLERANCE;
  if (!Number.isInteger(n) || n <= 0) return { scores: new Float64Array(0), iterations: 0 };

  // Graphe en CSR : comptage des arêtes valides par source, puis remplissage.
  const m = Math.min(from.length, to.length);
  const start = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    const f = from[e];
    const t = to[e];
    if (f >= 0 && f < n && t >= 0 && t < n && f !== t) start[f + 1]++;
    if (e % CHUNK === CHUNK - 1) yield;
  }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const total = start[n];
  const fill = new Int32Array(n);
  const targets = new Int32Array(total);
  for (let e = 0; e < m; e++) {
    const f = from[e];
    const t = to[e];
    if (f >= 0 && f < n && t >= 0 && t < n && f !== t) targets[start[f] + fill[f]++] = t;
    if (e % CHUNK === CHUNK - 1) yield;
  }
  // Dédoublonnage par ligne : tri puis compactage en place (w <= a, donc sans écrasement des valeurs à lire).
  const rowStart = new Int32Array(n + 1);
  const outDeg = new Int32Array(n);
  let w = 0;
  let work = 0;
  for (let i = 0; i < n; i++) {
    const a = start[i];
    const b = start[i + 1];
    rowStart[i] = w;
    if (b - a > 1) targets.subarray(a, b).sort();
    let prev = -1;
    for (let k = a; k < b; k++) {
      const t = targets[k];
      if (t !== prev) {
        targets[w++] = t;
        prev = t;
      }
    }
    outDeg[i] = w - rowStart[i];
    work += b - a + 1;
    if (work >= CHUNK) {
      work = 0;
      yield;
    }
  }
  rowStart[n] = w;

  let rank = new Float64Array(n).fill(1 / n);
  let next = new Float64Array(n);
  let iterations = 0;
  for (let it = 0; it < maxIter; it++) {
    iterations++;
    let sink = 0;
    next.fill(0);
    work = 0;
    for (let i = 0; i < n; i++) {
      const d = outDeg[i];
      if (d === 0) {
        sink += rank[i];
        continue;
      }
      const share = rank[i] / d;
      for (let k = rowStart[i], end = rowStart[i + 1]; k < end; k++) next[targets[k]] += share;
      work += d;
      if (work >= CHUNK) {
        work = 0;
        yield;
      }
    }
    const base = (1 - damping) / n + (damping * sink) / n;
    let diff = 0;
    for (let j = 0; j < n; j++) {
      const v = base + damping * next[j];
      diff += Math.abs(v - rank[j]);
      next[j] = v;
    }
    const swap = rank;
    rank = next;
    next = swap;
    yield;
    if (diff < tolerance) break;
  }
  // Renormalisation (erreurs d'arrondi) pour une somme égale à 1.
  let sum = 0;
  for (let i = 0; i < n; i++) sum += rank[i];
  if (sum > 0 && Math.abs(sum - 1) > 1e-15) for (let i = 0; i < n; i++) rank[i] /= sum;
  return { scores: rank, iterations };
}

/** Calcul complet, synchrone : scores bruts (somme 1) et nombre d'itérations réellement effectuées. */
export function pageRankWithStats(n: number, from: Int32Array, to: Int32Array, opts: PageRankOptions = {}): RankResult {
  const steps = rankSteps(n, from, to, opts);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * Même calcul, par tranches : rend la main à la boucle d'événements entre deux tranches (au plus ~100 000 arêtes
 * parcourues d'affilée), pour ne pas bloquer le worker. Résultat identique à `pageRankWithStats`.
 */
export async function pageRankAsync(n: number, from: Int32Array, to: Int32Array, opts: PageRankOptions = {}): Promise<RankResult> {
  const steps = rankSteps(n, from, to, opts);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    await yieldToEventLoop();
  }
}

/** PageRank pur : n pages, arêtes (from[i] -> to[i]) ; renvoie le score BRUT (somme 1). */
export function pageRank(n: number, from: Int32Array, to: Int32Array, opts?: PageRankOptions): Float64Array {
  return pageRankWithStats(n, from, to, opts).scores;
}

/** Échelle logarithmique 0 à 100 (min -> 0, max -> 100), arrondie à 2 décimales ; égalité -> 50. */
export function normalizeLinkRank(raw: Float64Array): Float64Array {
  const n = raw.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    if (raw[i] < min) min = raw[i];
    if (raw[i] > max) max = raw[i];
  }
  const floor = Number.MIN_VALUE;
  const lmin = Math.log(Math.max(min, floor));
  const lmax = Math.log(Math.max(max, floor));
  const span = lmax - lmin;
  if (!(span > 1e-12)) return out.fill(50);
  for (let i = 0; i < n; i++) {
    const v = ((Math.log(Math.max(raw[i], floor)) - lmin) / span) * 100;
    out[i] = Math.round(Math.min(100, Math.max(0, v)) * 100) / 100;
  }
  return out;
}

/** Indice de `id` dans `ids` (trié croissant), ou -1. */
function indexOfId(ids: Int32Array, id: number): number {
  let lo = 0;
  let hi = ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = ids[mid];
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** Résultat du calcul LinkRank, sans écriture : identifiants de pages (croissants) et score normalisé de chacune. */
export type LinkRankValues = { pageIds: Int32Array; scores: Float64Array; pages: number; links: number; iterations: number };

/**
 * Calcule le LinkRank d'un audit SANS rien écrire : renvoie les identifiants de pages et les scores normalisés (0 à 100).
 * Audit sans page : tableaux vides ; audit sans lien : toutes les pages valent 50.
 */
export async function computeLinkRankValues(auditId: string): Promise<LinkRankValues> {
  // Import différé : les fonctions pures (pageRank, normalizeLinkRank) restent utilisables sans ouvrir la base.
  const { prisma } = await import("@/lib/db");
  const pageCount = await prisma.auditPage.count({ where: { auditId } });
  if (pageCount === 0) return { pageIds: new Int32Array(0), scores: new Float64Array(0), pages: 0, links: 0, iterations: 0 };

  // Identifiants de pages, par curseur sur id (ordre croissant : recherche dichotomique ensuite).
  let ids = new Int32Array(pageCount);
  let n = 0;
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, id: { gt: cursor } },
      select: { id: true },
      orderBy: { id: "asc" },
      take: PAGE_BATCH,
    });
    if (rows.length === 0) break;
    if (n + rows.length > ids.length) {
      const grown = new Int32Array(n + rows.length);
      grown.set(ids.subarray(0, n));
      ids = grown;
    }
    for (const r of rows) ids[n++] = r.id;
    cursor = rows[rows.length - 1].id;
    if (rows.length < PAGE_BATCH) break;
    await yieldToEventLoop();
  }
  const pageIds = ids.subarray(0, n);

  const linkWhere = { auditId, isInternal: true, nofollow: false, toPageId: { not: null } } as const;
  // Pas de décompte préalable (balayage complet de la table, un seul bloc SQL de plusieurs centaines de ms) : croissance par doublement.
  let from = new Int32Array(INITIAL_LINKS);
  let to = new Int32Array(INITIAL_LINKS);
  let m = 0;
  let linkCursor = 0;
  for (;;) {
    const rows = await prisma.auditLink.findMany({
      where: { ...linkWhere, id: { gt: linkCursor } },
      select: { id: true, fromPageId: true, toPageId: true },
      orderBy: { id: "asc" },
      take: LINK_BATCH,
    });
    if (rows.length === 0) break;
    if (m + rows.length > from.length) {
      const size = Math.max(from.length * 2, m + rows.length);
      const f2 = new Int32Array(size);
      const t2 = new Int32Array(size);
      f2.set(from.subarray(0, m));
      t2.set(to.subarray(0, m));
      from = f2;
      to = t2;
    }
    for (const r of rows) {
      if (r.toPageId == null) continue;
      const a = indexOfId(pageIds, r.fromPageId);
      const b = indexOfId(pageIds, r.toPageId);
      if (a < 0 || b < 0) continue;
      from[m] = a;
      to[m] = b;
      m++;
    }
    linkCursor = rows[rows.length - 1].id;
    if (rows.length < LINK_BATCH) break;
    await yieldToEventLoop();
  }

  const { scores, iterations } = await pageRankAsync(n, from.subarray(0, m), to.subarray(0, m));
  const normalized = normalizeLinkRank(scores);

  return { pageIds, scores: normalized, pages: n, links: m, iterations };
}

/**
 * Table pageId -> score normalisé : les valeurs EXACTES que `buildLinkRankOps` écrit (même tableau). Aller-retour par la colonne
 * Float de SQLite sans perte : les scores sont des doubles arrondis à 2 décimales, stockés en REAL (8 octets).
 */
export function linkRankById(values: Pick<LinkRankValues, "pageIds" | "scores">): Map<number, number> {
  const map = new Map<number, number>();
  for (let i = 0; i < values.pageIds.length; i++) map.set(values.pageIds[i], values.scores[i]);
  return map;
}

/** Lignes (id, score) par instruction UPDATE ... FROM (2 variables liées par ligne : bien sous la limite de SQLite). */
const UPDATE_ROWS_PER_OP = 5000;

/**
 * Opérations Prisma (non exécutées) qui écrivent les scores dans AuditPage.linkRank, à passer à `prisma.$transaction([...])`.
 * Une instruction `WITH v AS (VALUES ...) UPDATE ... FROM v` par paquet de 5 000 pages, valeurs LIÉES (gabarit étiqueté, jamais de SQL
 * construit à la main) : mesuré, bien plus rapide que 10 000 updates unitaires (surcoût par instruction de la couche Prisma).
 * Seule la colonne linkRank est modifiée.
 */
export async function buildLinkRankOps(values: Pick<LinkRankValues, "pageIds" | "scores">) {
  // Imports différés : les fonctions pures de ce fichier restent utilisables sans ouvrir la base.
  const { prisma } = await import("@/lib/db");
  const { Prisma } = await import("@/generated/prisma/client");
  const ops = [];
  for (let i = 0; i < values.pageIds.length; i += UPDATE_ROWS_PER_OP) {
    const end = Math.min(i + UPDATE_ROWS_PER_OP, values.pageIds.length);
    const rows = [];
    for (let k = i; k < end; k++) rows.push(Prisma.sql`(${values.pageIds[k]}, ${values.scores[k]})`);
    ops.push(prisma.$executeRaw`WITH v(id, score) AS (VALUES ${Prisma.join(rows)}) UPDATE "AuditPage" SET "linkRank" = v.score FROM v WHERE "AuditPage"."id" = v.id`);
    await yieldToEventLoop();
  }
  return ops;
}

/**
 * Calcule le LinkRank d'un audit et l'écrit dans AuditPage.linkRank (seule colonne modifiée), en une transaction tableau.
 * Idempotent. Audit sans page : rien n'est écrit ; audit sans lien : toutes les pages valent 50.
 * finalizeAudit n'utilise pas cette fonction : il joint buildLinkRankOps à sa propre transaction.
 */
export async function computeLinkRank(auditId: string): Promise<{ pages: number; links: number; iterations: number }> {
  const values = await computeLinkRankValues(auditId);
  if (values.pages > 0) {
    const { prisma } = await import("@/lib/db");
    await prisma.$transaction(await buildLinkRankOps(values));
  }
  return { pages: values.pages, links: values.links, iterations: values.iterations };
}

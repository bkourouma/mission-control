/**
 * Générateurs d'idées « audit » du plan d'actions : ils lisent le DERNIER audit terminé (statut SUCCESS) et non purgé du
 * site, sans aucun appel externe. Un site sans audit lisible ne donne aucune idée.
 *
 * ── Volet « technical » (source « audit ») ──
 * Règle « audit-issue » : une idée par contrôle d'audit en problème (subject = identifiant du contrôle).
 *  - Priorité : plafond selon la gravité (ERROR : haute au plus ; WARNING : moyenne au plus ; NOTICE : basse), modulé par
 *    l'impact mesuré. Quand le site a des données Search Console non périmées et que les pages concernées pèsent moins de
 *    1 % des impressions du site sur la fenêtre (y compris 0), la priorité descend d'un cran (ERROR : moyenne ; WARNING :
 *    basse ; NOTICE reste basse). Sans donnée Search Console, ou pour un contrôle de site (impressions inconnues), le plafond
 *    est gardé. Exception : un contrôle dont le défaut empêche la page d'avoir des impressions (VISIBILITY_SUPPRESSING_CHECKS :
 *    page bloquée, en erreur, noindex, canonique ou redirection fautive, etc.) et un contrôle personnalisé (« custom:… »)
 *    ne descendent jamais : manquer d'impressions est alors la conséquence du défaut. Il n'y a plus de montée selon le nombre de pages : un défaut répandu mais sans visite n'est pas urgent.
 *  - Impact : impressions et clics des pages concernées lus par `getAuditIssues` (module d'audit), total du site = somme des
 *    impressions de toutes les pages de Search Console. Un échec de lecture Search Console ne fait pas échouer le générateur :
 *    repli sans impact (plafond de la gravité).
 *  - Exclus : les contrôles « informatifs » du catalogue (simples répartitions), les contrôles personnalisés dont le nom
 *    a été supprimé, et les contrôles de liens déjà traités par le volet « links » (page-orphan, internal-link-broken,
 *    page-one-inlink) pour éviter le doublon.
 *  - Titre : « Corriger : <libellé du contrôle> (<n> pages) ». Justification : controle (libellé du contrôle), gravite (en français), occurrences, pages,
 *    pages_explorees, part_pages_pct (part des pages explorées, en pourcentage de 0 à 100), impressions_concernees et
 *    clics_concernes (null quand ils sont inconnus).
 *
 * ── Volet « links » (source « audit ») ──
 * Règle « orphan-pages » : UNE idée pour le site (subject = « site »), seulement s'il existe au moins une page orpheline.
 *  - Définition identique au contrôle « page-orphan » et aux statistiques du robot : page HTML lue (2xx, sans erreur de
 *    récupération, type HTML ou inconnu), présente dans le sitemap, jamais atteinte par un lien (profondeur nulle). Aucune
 *    orpheline si la source « site » (suivre les liens) était désactivée dans les réglages de l'audit.
 *  - Priorité haute si les orphelines représentent au moins 10 % des pages explorées OU au moins 20 pages ; sinon moyenne
 *    à partir de 3 pages ; sinon basse. Exemples : 3 adresses au plus.
 * Règle « weakly-linked » : pages importantes peu liées (une idée par page, subject = adresse de la page).
 *  - Page indexable (non bloquée par robots.txt), statut 200, au plus 1 page source interne, profondeur d'au moins 1
 *    (l'accueil est exclu).
 *  - Priorité basse ; moyenne si la page figure aussi dans le sitemap et que sa profondeur est d'au moins 4.
 * Règle « broken-internal-links » : liens internes dont la cible répond 4xx ou 5xx (une idée par page cible cassée,
 *  subject = adresse de la cible).
 *  - Priorité haute si la cible est liée depuis au moins 5 pages OU répond en 5xx ; sinon moyenne. Exemples : 3 pages
 *    sources au plus.
 *
 * Plafond : au plus MAX_CANDIDATES_PER_RULE idées par règle (les plus prioritaires d'abord). Les requêtes sont bornées :
 * agrégats SQL et listes limitées, jamais un audit entier en mémoire.
 */
import { prisma } from "@/lib/db";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { loadFollowLinks } from "@/lib/seo/audit/checks-logic-data";
import { loadGscMetricsForAudit } from "@/lib/seo/audit/gsc-impact";
import { getAuditIssues } from "@/lib/seo/audit/score-issues";
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/seo/audit/types";
import { capCandidates, cleanRationale, cleanTitle, MAX_CANDIDATES_PER_RULE, type IdeaCandidate, type IdeaGenerator } from "./idea-candidate";
import { VISIBILITY_SUPPRESSING_CHECKS } from "./audit-priority-basis";
import { severityLabel } from "./rationale-labels";
import type { IdeaPriority } from "./types";

// ─────────────────────────────────────────────────────────────
// Seuils (voir l'en-tête)
// ─────────────────────────────────────────────────────────────

/** Part (en pourcentage) des impressions du site en dessous de laquelle un contrôle perd un cran de priorité. */
export const LOW_IMPACT_SHARE_PCT = 1;

const ORPHAN_HIGH_COUNT = 20;
const ORPHAN_MEDIUM_COUNT = 3;
const EXAMPLES_MAX = 3;

const WEAK_MAX_INLINKS = 1;
const WEAK_MEDIUM_MIN_DEPTH = 4;

const BROKEN_HIGH_SOURCES = 5;

/** Contrôles de liens couverts par le volet « links » : écartés du volet technique. */
export const LINK_HANDLED_CHECKS: readonly string[] = ["page-orphan", "internal-link-broken", "page-one-inlink"];

export { VISIBILITY_SUPPRESSING_CHECKS };

/** Pages d'exemple gardées par contrôle d'audit. */
export const EXAMPLE_PAGES_MAX = 5;
/** Longueur maximale de la justification « pages_exemples » (limite d'une valeur de justification : 500). */
const EXAMPLE_PAGES_CHARS = 480;

/** Adresses jointes par « ; », sans jamais couper une adresse en deux ; null s'il n'y en a aucune. */
export function joinExamplePages(urls: readonly string[] | undefined): string | null {
  const kept: string[] = [];
  let length = 0;
  for (const url of (urls ?? []).slice(0, EXAMPLE_PAGES_MAX)) {
    const next = length + url.length + (kept.length > 0 ? 3 : 0);
    if (next > EXAMPLE_PAGES_CHARS) break;
    kept.push(url);
    length = next;
  }
  return kept.length > 0 ? kept.join(" ; ") : null;
}

const SEVERITY_RANK: Record<AuditSeverity, number> = { ERROR: 0, WARNING: 1, NOTICE: 2 };
const CUSTOM_PREFIX = "custom:";

// ─────────────────────────────────────────────────────────────
// Entrées des fonctions pures
// ─────────────────────────────────────────────────────────────

export interface AuditIssueInput {
  checkId: string;
  severity: AuditSeverity;
  /** Occurrences (lignes de problème). */
  count: number;
  /** Pages distinctes concernées (0 pour un problème de site). */
  pageCount: number;
  label: string;
  /** Contrôle de répartition du catalogue : jamais proposé. */
  informational?: boolean;
  /** Contrôle personnalisé dont la ligne n'existe plus : jamais proposé. */
  deletedCustom?: boolean;
  /** Impressions et clics Search Console des pages concernées ; null ou absent = inconnus (aucune donnée, contrôle de site). */
  impressions?: number | null;
  clicks?: number | null;
  /** Adresses de quelques pages concernées (5 au plus), recopiées dans la tâche ; absent ou vide : aucune. */
  examplePages?: readonly string[];
}

export interface TechnicalIdeaInput {
  /** Pages explorées par l'audit. */
  totalPages: number;
  issues: AuditIssueInput[];
  /** Impressions de toutes les pages du site sur la fenêtre Search Console ; null ou absent = pas de donnée exploitable. */
  siteImpressions?: number | null;
}

export interface WeakPageInput {
  url: string;
  statusCode: number | null;
  indexable: boolean;
  /** Pages sources internes distinctes. */
  inlinks: number;
  depth: number | null;
  inSitemap: boolean;
}

export interface BrokenTargetInput {
  url: string;
  status: number;
  /** Liens internes qui mènent à cette cible. */
  linkCount: number;
  /** Pages sources distinctes. */
  sourceCount: number;
  sourceExamples: string[];
}

export interface LinkIdeaInput {
  totalPages: number;
  orphanCount: number;
  orphanExamples: string[];
  weakPages: WeakPageInput[];
  brokenTargets: BrokenTargetInput[];
}

export interface AuditIdeaInput {
  technical: TechnicalIdeaInput;
  links: LinkIdeaInput;
}

// ─────────────────────────────────────────────────────────────
// Fonctions pures
// ─────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

const PRIORITY_CAP: Record<AuditSeverity, IdeaPriority> = { ERROR: "high", WARNING: "medium", NOTICE: "low" };
const ONE_NOTCH_LOWER: Record<IdeaPriority, IdeaPriority> = { high: "medium", medium: "low", low: "low" };

/**
 * Priorité d'un contrôle d'audit : plafond de la gravité, un cran de moins quand les pages concernées pèsent moins de 1 % des
 * impressions du site. Impressions ou total inconnus (ou total nul) : le plafond est gardé. Les contrôles de
 * VISIBILITY_SUPPRESSING_CHECKS et les contrôles personnalisés (« custom:… ») gardent toujours le plafond.
 */
export function technicalPriority(severity: AuditSeverity, impressions: number | null = null, siteImpressions: number | null = null, checkId: string | null = null): IdeaPriority {
  const cap = PRIORITY_CAP[severity];
  if (checkId !== null && (checkId.startsWith(CUSTOM_PREFIX) || VISIBILITY_SUPPRESSING_CHECKS.includes(checkId))) return cap;
  if (impressions === null || siteImpressions === null || !(siteImpressions > 0)) return cap;
  return impressions * 100 < siteImpressions * LOW_IMPACT_SHARE_PCT ? ONE_NOTCH_LOWER[cap] : cap;
}

/** Règle « audit-issue » : une candidate par contrôle d'audit en problème. */
export function technicalIdeaCandidates(input: TechnicalIdeaInput): IdeaCandidate[] {
  const { totalPages } = input;
  const kept = input.issues
    .filter((i) => i.count > 0 && !i.informational && !i.deletedCustom && !LINK_HANDLED_CHECKS.includes(i.checkId))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.pageCount - a.pageCount || b.count - a.count || a.checkId.localeCompare(b.checkId));
  const list: IdeaCandidate[] = kept.map((i) => {
    const pagesText = i.pageCount > 0 ? ` (${i.pageCount} ${plural(i.pageCount, "page", "pages")})` : "";
    return {
      type: "technical",
      source: "audit",
      rule: "audit-issue",
      subject: i.checkId,
      page: null,
      keyword: null,
      title: cleanTitle(`Corriger : ${i.label}${pagesText}`),
      rationale: cleanRationale({
        controle: i.label,
        gravite: severityLabel(i.severity),
        occurrences: i.count,
        pages: i.pageCount,
        pages_explorees: totalPages,
        part_pages_pct: totalPages > 0 ? (i.pageCount / totalPages) * 100 : 0,
        impressions_concernees: i.impressions ?? null,
        clics_concernes: i.clicks ?? null,
        ...(joinExamplePages(i.examplePages) ? { pages_exemples: joinExamplePages(i.examplePages) } : {}),
      }),
      priority: technicalPriority(i.severity, i.impressions ?? null, input.siteImpressions ?? null, i.checkId),
    };
  });
  return capCandidates(list);
}

/** Priorité de l'idée « pages orphelines » (au moins 1 orpheline). */
export function orphanPriority(orphanCount: number, totalPages: number): IdeaPriority {
  if (orphanCount >= ORPHAN_HIGH_COUNT || (totalPages > 0 && orphanCount * 10 >= totalPages)) return "high";
  return orphanCount >= ORPHAN_MEDIUM_COUNT ? "medium" : "low";
}

/** Priorité d'une cible de liens cassés. */
export function brokenPriority(sourceCount: number, status: number): IdeaPriority {
  return sourceCount >= BROKEN_HIGH_SOURCES || status >= 500 ? "high" : "medium";
}

/** Priorité d'une page peu liée. */
export function weakPriority(p: Pick<WeakPageInput, "inSitemap" | "depth">): IdeaPriority {
  return p.inSitemap && p.depth !== null && p.depth >= WEAK_MEDIUM_MIN_DEPTH ? "medium" : "low";
}

/** Règles « orphan-pages », « weakly-linked » et « broken-internal-links ». */
export function linkIdeaCandidates(input: LinkIdeaInput): IdeaCandidate[] {
  const out: IdeaCandidate[] = [];

  if (input.orphanCount >= 1) {
    const n = input.orphanCount;
    out.push({
      type: "links",
      source: "audit",
      rule: "orphan-pages",
      subject: "site",
      page: null,
      keyword: null,
      title: cleanTitle(`Relier ${n} ${plural(n, "page orpheline", "pages orphelines")} au maillage interne`),
      rationale: cleanRationale({
        pages_orphelines: n,
        pages_explorees: input.totalPages,
        exemples: input.orphanExamples.slice(0, EXAMPLES_MAX).join(" ; "),
      }),
      priority: orphanPriority(n, input.totalPages),
    });
  }

  const weak: IdeaCandidate[] = input.weakPages
    .filter((p) => p.statusCode === 200 && p.indexable && p.inlinks <= WEAK_MAX_INLINKS && p.depth !== null && p.depth >= 1)
    .map((p) => ({
      type: "links",
      source: "audit",
      rule: "weakly-linked",
      subject: p.url,
      page: p.url,
      keyword: null,
      title: cleanTitle(`Ajouter des liens internes vers cette page peu liée : ${p.url}`),
      rationale: cleanRationale({ liens_entrants: p.inlinks, profondeur: p.depth, dans_sitemap: p.inSitemap }),
      priority: weakPriority(p),
    }));
  out.push(...capCandidates(weak));

  const broken: IdeaCandidate[] = input.brokenTargets
    .filter((t) => t.status >= 400 && t.linkCount > 0)
    .map((t) => ({
      type: "links",
      source: "audit",
      rule: "broken-internal-links",
      subject: t.url,
      page: t.url,
      keyword: null,
      title: cleanTitle(`Corriger les liens internes qui mènent à une page en erreur ${t.status} : ${t.url}`),
      rationale: cleanRationale({
        statut_http: t.status,
        liens_entrants: t.linkCount,
        pages_sources: t.sourceCount,
        exemples: t.sourceExamples.slice(0, EXAMPLES_MAX).join(" ; "),
      }),
      priority: brokenPriority(t.sourceCount, t.status),
    }));
  out.push(...capCandidates(broken));

  return out;
}

// ─────────────────────────────────────────────────────────────
// Chargeur Prisma
// ─────────────────────────────────────────────────────────────

const isSeverity = (v: string): v is AuditSeverity => (AUDIT_SEVERITIES as readonly string[]).includes(v);

const emptyInput = (): AuditIdeaInput => ({
  technical: { totalPages: 0, issues: [] },
  links: { totalPages: 0, orphanCount: 0, orphanExamples: [], weakPages: [], brokenTargets: [] },
});

type CheckImpact = { impressions: number | null; clicks: number | null };

/** Impact Search Console par contrôle et total du site ; tout est nul si la lecture échoue ou si le site n'a pas de donnée récente. */
async function loadImpact(siteId: string, auditId: string): Promise<{ byCheck: Map<string, CheckImpact>; siteImpressions: number | null }> {
  const none = { byCheck: new Map<string, CheckImpact>(), siteImpressions: null };
  try {
    const gscMetrics = await loadGscMetricsForAudit(siteId, auditId);
    if (!gscMetrics.hasData) return none;
    const result = await getAuditIssues(siteId, { auditId, sort: "severity", gscMetrics });
    let siteImpressions = 0;
    for (const m of gscMetrics.byKey.values()) siteImpressions += m.impressions;
    const byCheck = new Map<string, CheckImpact>(result.issues.map((i) => [i.checkId, { impressions: i.impressions, clicks: i.clicks }]));
    return { byCheck, siteImpressions };
  } catch {
    return none;
  }
}

/** Quelques pages concernées par contrôle (5 au plus, ordre stable) ; vide si la lecture échoue : l'idée reste proposée sans exemples. */
async function loadExamplePages(auditId: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    const rows = await prisma.$queryRaw<{ checkId: string; url: string }[]>`
      SELECT checkId AS checkId, url AS url FROM (
        SELECT d.checkId AS checkId, p.url AS url, ROW_NUMBER() OVER (PARTITION BY d.checkId ORDER BY d.pageId) AS rn
        FROM (SELECT DISTINCT checkId, pageId FROM AuditIssue WHERE auditId = ${auditId} AND pageId IS NOT NULL) d
        JOIN AuditPage p ON p.id = d.pageId
      ) WHERE rn <= ${EXAMPLE_PAGES_MAX} ORDER BY checkId, rn`;
    for (const r of rows) out.set(r.checkId, [...(out.get(r.checkId) ?? []), r.url]);
  } catch {
    // Sans exemples : la tâche garde son titre et sa description d'origine.
  }
  return out;
}

async function loadIssues(siteId: string, auditId: string, impact: Map<string, CheckImpact>): Promise<AuditIssueInput[]> {
  const examples = await loadExamplePages(auditId);
  const [groups, pageRows] = await Promise.all([
    prisma.auditIssue.groupBy({ by: ["checkId", "severity"], where: { auditId }, _count: { _all: true } }),
    prisma.$queryRaw<{ checkId: string; n: bigint | number }[]>`
      SELECT checkId AS checkId, COUNT(DISTINCT pageId) AS n FROM AuditIssue
      WHERE auditId = ${auditId} AND pageId IS NOT NULL GROUP BY checkId`,
  ]);
  const pageCounts = new Map(pageRows.map((r) => [r.checkId, Number(r.n)]));

  // Un contrôle n'écrit normalement qu'un niveau ; sinon le plus grave l'emporte.
  const merged = new Map<string, { severity: AuditSeverity; count: number }>();
  for (const g of groups) {
    if (!isSeverity(g.severity)) continue;
    const cur = merged.get(g.checkId);
    if (!cur) merged.set(g.checkId, { severity: g.severity, count: g._count._all });
    else {
      cur.count += g._count._all;
      if (SEVERITY_RANK[g.severity] < SEVERITY_RANK[cur.severity]) cur.severity = g.severity;
    }
  }

  const customIds = [...merged.keys()].filter((id) => id.startsWith(CUSTOM_PREFIX)).map((id) => id.slice(CUSTOM_PREFIX.length));
  const customRows = customIds.length ? await prisma.siteCustomCheck.findMany({ where: { siteId, id: { in: customIds } }, select: { id: true, name: true } }) : [];
  const customById = new Map(customRows.map((r) => [r.id, r.name]));

  const issues: AuditIssueInput[] = [];
  for (const [checkId, m] of merged) {
    const found = impact.get(checkId);
    const base = { checkId, severity: m.severity, count: m.count, pageCount: pageCounts.get(checkId) ?? 0, impressions: found?.impressions ?? null, clicks: found?.clicks ?? null, examplePages: examples.get(checkId) ?? [] };
    if (checkId.startsWith(CUSTOM_PREFIX)) {
      const name = customById.get(checkId.slice(CUSTOM_PREFIX.length));
      issues.push({ ...base, label: name ?? checkId, deletedCustom: name === undefined });
      continue;
    }
    const def = getCheck(checkId);
    issues.push({ ...base, label: def ? def.label : checkId, informational: def?.informational === true });
  }
  return issues;
}

async function loadLinkInput(auditId: string, totalPages: number): Promise<LinkIdeaInput> {
  const followLinks = await loadFollowLinks(auditId);
  // Même définition que le contrôle « page-orphan » (checks-logic-pages-b.ts) et que persist.ts.
  const orphanWhere = {
    auditId,
    inSitemap: true,
    depth: null,
    statusCode: { gte: 200, lt: 300 },
    fetchError: null,
    OR: [{ contentType: null }, { contentType: "" }, { contentType: { contains: "html" } }],
  };
  const weakBase = { auditId, statusCode: 200, indexable: true, blockedByRobots: false, inlinks: { lte: WEAK_MAX_INLINKS }, depth: { gte: 1 } };
  const weakMedium = { inSitemap: true, depth: { gte: WEAK_MEDIUM_MIN_DEPTH } };
  const weakSelect = { url: true, statusCode: true, indexable: true, inlinks: true, depth: true, inSitemap: true } as const;

  const [orphanCount, orphanRows, weakImportant, weakOthers, brokenRows] = await Promise.all([
    followLinks ? prisma.auditPage.count({ where: orphanWhere }) : Promise.resolve(0),
    followLinks ? prisma.auditPage.findMany({ where: orphanWhere, orderBy: { id: "asc" }, take: EXAMPLES_MAX, select: { url: true } }) : Promise.resolve([]),
    prisma.auditPage.findMany({ where: { ...weakBase, ...weakMedium }, orderBy: [{ depth: "desc" }, { id: "asc" }], take: MAX_CANDIDATES_PER_RULE, select: weakSelect }),
    prisma.auditPage.findMany({
      where: { ...weakBase, NOT: weakMedium },
      orderBy: [{ inlinks: "asc" }, { depth: "asc" }, { id: "asc" }],
      take: MAX_CANDIDATES_PER_RULE,
      select: weakSelect,
    }),
    prisma.$queryRaw<{ toPageId: number; links: bigint | number; sources: bigint | number; status: number }[]>`
      SELECT toPageId AS toPageId, COUNT(*) AS links, COUNT(DISTINCT fromPageId) AS sources, MAX(toStatus) AS status
      FROM AuditLink
      WHERE auditId = ${auditId} AND isInternal = 1 AND toStatus >= 400 AND toPageId IS NOT NULL
      GROUP BY toPageId ORDER BY sources DESC, toPageId ASC LIMIT ${MAX_CANDIDATES_PER_RULE}`,
  ]);

  const targetIds = brokenRows.map((r) => r.toPageId);
  const targets = targetIds.length ? await prisma.auditPage.findMany({ where: { auditId, id: { in: targetIds } }, select: { id: true, url: true } }) : [];
  const urlById = new Map(targets.map((p) => [p.id, p.url]));
  const brokenTargets: BrokenTargetInput[] = [];
  for (const r of brokenRows) {
    const url = urlById.get(r.toPageId);
    if (!url) continue;
    const sources = await prisma.auditLink.findMany({
      where: { auditId, toPageId: r.toPageId, isInternal: true },
      distinct: ["fromPageId"],
      orderBy: { fromPageId: "asc" },
      take: EXAMPLES_MAX,
      select: { fromPage: { select: { url: true } } },
    });
    brokenTargets.push({ url, status: Number(r.status), linkCount: Number(r.links), sourceCount: Number(r.sources), sourceExamples: sources.map((s) => s.fromPage.url) });
  }

  return {
    totalPages,
    orphanCount,
    orphanExamples: orphanRows.map((p) => p.url),
    weakPages: [...weakImportant, ...weakOthers],
    brokenTargets,
  };
}

/** Lit le dernier audit SUCCESS non purgé du site ; tableaux vides s'il n'y en a pas. */
export async function loadAuditIdeaInput(siteId: string): Promise<AuditIdeaInput> {
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, pagesCrawled: true },
  });
  if (!audit) return emptyInput();
  const impact = await loadImpact(siteId, audit.id);
  const [issues, links] = await Promise.all([loadIssues(siteId, audit.id, impact.byCheck), loadLinkInput(audit.id, audit.pagesCrawled)]);
  return { technical: { totalPages: audit.pagesCrawled, issues, siteImpressions: impact.siteImpressions }, links };
}

export const generateAuditIdeas: IdeaGenerator = async (siteId) => {
  const input = await loadAuditIdeaInput(siteId);
  return [...technicalIdeaCandidates(input.technical), ...linkIdeaCandidates(input.links)];
};

/**
 * Générateurs d'idées « audit » du plan d'actions : ils lisent le DERNIER audit terminé (statut SUCCESS) et non purgé du
 * site, sans aucun appel externe. Un site sans audit lisible ne donne aucune idée.
 *
 * ── Volet « technical » (source « audit ») ──
 * Règle « audit-issue » : une idée par contrôle d'audit en problème (subject = identifiant du contrôle).
 *  - ERROR : priorité haute.
 *  - WARNING : priorité moyenne ; haute si le contrôle touche au moins 25 % des pages explorées ET au moins 5 pages.
 *  - NOTICE : priorité basse ; moyenne si le contrôle touche au moins 25 % des pages explorées ET au moins 10 pages.
 *  - Un contrôle de site (aucune page concernée) ou un audit sans page explorée garde la priorité de son niveau, sans montée.
 *  - Exclus : les contrôles « informatifs » du catalogue (simples répartitions), les contrôles personnalisés dont le nom
 *    a été supprimé, et les contrôles de liens déjà traités par le volet « links » (page-orphan, internal-link-broken,
 *    page-one-inlink) pour éviter le doublon.
 *  - Titre : « Corriger : <libellé du contrôle> (<n> pages) ». Justification : controle (libellé du contrôle), gravite (en français), occurrences, pages,
 *    pages_explorees, part_pages_pct (part des pages explorées, en pourcentage de 0 à 100).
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
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/seo/audit/types";
import { capCandidates, cleanRationale, cleanTitle, MAX_CANDIDATES_PER_RULE, type IdeaCandidate, type IdeaGenerator } from "./idea-candidate";
import { severityLabel } from "./rationale-labels";
import type { IdeaPriority } from "./types";

// ─────────────────────────────────────────────────────────────
// Seuils (voir l'en-tête)
// ─────────────────────────────────────────────────────────────

const WARNING_ESCALATION_MIN_PAGES = 5;
const NOTICE_ESCALATION_MIN_PAGES = 10;

const ORPHAN_HIGH_COUNT = 20;
const ORPHAN_MEDIUM_COUNT = 3;
const EXAMPLES_MAX = 3;

const WEAK_MAX_INLINKS = 1;
const WEAK_MEDIUM_MIN_DEPTH = 4;

const BROKEN_HIGH_SOURCES = 5;

/** Contrôles de liens couverts par le volet « links » : écartés du volet technique. */
export const LINK_HANDLED_CHECKS: readonly string[] = ["page-orphan", "internal-link-broken", "page-one-inlink"];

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
}

export interface TechnicalIdeaInput {
  /** Pages explorées par l'audit. */
  totalPages: number;
  issues: AuditIssueInput[];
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

/** Priorité d'un contrôle d'audit : niveau de départ, montée si le contrôle est répandu (25 % des pages explorées au moins). */
export function technicalPriority(severity: AuditSeverity, pageCount: number, totalPages: number): IdeaPriority {
  const widespread = totalPages > 0 && pageCount * 4 >= totalPages; // comparaison entière : pas d'erreur d'arrondi au seuil
  if (severity === "ERROR") return "high";
  if (severity === "WARNING") return widespread && pageCount >= WARNING_ESCALATION_MIN_PAGES ? "high" : "medium";
  return widespread && pageCount >= NOTICE_ESCALATION_MIN_PAGES ? "medium" : "low";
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
      }),
      priority: technicalPriority(i.severity, i.pageCount, totalPages),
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

async function loadIssues(siteId: string, auditId: string): Promise<AuditIssueInput[]> {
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
    const base = { checkId, severity: m.severity, count: m.count, pageCount: pageCounts.get(checkId) ?? 0 };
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
  const [issues, links] = await Promise.all([loadIssues(siteId, audit.id), loadLinkInput(audit.id, audit.pagesCrawled)]);
  return { technical: { totalPages: audit.pagesCrawled, issues }, links };
}

export const generateAuditIdeas: IdeaGenerator = async (siteId) => {
  const input = await loadAuditIdeaInput(siteId);
  return [...technicalIdeaCandidates(input.technical), ...linkIdeaCandidates(input.links)];
};

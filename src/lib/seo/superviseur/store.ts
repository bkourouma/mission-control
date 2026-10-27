import type { Prisma, SeoRecommendation as RecommendationRow } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { fingerprintOf } from "./empreinte";
import { maskAndClip } from "./masque";
import { transition } from "./statuts";
import type {
  CiState,
  IntegrationState,
  PrState,
  Recommendation,
  RecommendationCandidate,
  RecommendationEffort,
  RecommendationKind,
  RecommendationPriority,
  RecommendationSource,
  RecommendationStatus,
} from "./types";
import {
  CI_STATES,
  DETAIL_MAX_CHARS,
  DISMISS_REASON_MAX_CHARS,
  ERRORS_MAX_CHARS,
  INTEGRATION_STATES,
  PR_STATES,
  RATIONALE_MAX_CHARS,
  REFRESHABLE_STATUSES,
  RECOMMENDATION_EFFORTS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  RECOMMENDATION_STATUSES,
  TITLE_MAX_CHARS,
} from "./types";

/**
 * Stockage des recommandations du superviseur SEO (table SeoRecommendation).
 * Règle d'or : un nouveau dépôt ne change JAMAIS le statut d'une recommandation existante (voir `upsertRecommendation`).
 */

// ── Erreurs ──────────────────────────────────────────────────

export class RecommendationIntrouvable extends Error {
  constructor(readonly id: string) {
    super(`Recommandation introuvable (${id}).`);
    this.name = "RecommendationIntrouvable";
  }
}

/** Le statut a changé entre la lecture et l'écriture (contrôle optimiste). */
export class StatutModifieEntreTemps extends Error {
  constructor() {
    super("Le statut a changé entre-temps, rechargez.");
    this.name = "StatutModifieEntreTemps";
  }
}

/** Une valeur fournie n'appartient pas aux listes connues du contrat. */
export class ValeurRecommandationInvalide extends Error {
  constructor(champ: string, valeur: unknown) {
    super(`Valeur invalide pour « ${champ} » : ${String(valeur)}.`);
    this.name = "ValeurRecommandationInvalide";
  }
}

// ── Conversion ligne → contrat ───────────────────────────────

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function pick<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return oneOf(list, value) ? value : fallback;
}

function pickOrNull<T extends string>(list: readonly T[], value: unknown): T | null {
  return oneOf(list, value) ? value : null;
}

/**
 * Ligne Prisma → type du contrat. Une valeur hors liste (donnée ancienne ou corrompue) retombe sur un défaut sûr sans lever :
 * statut inconnu → PROPOSED (jamais exécuté sans accord), source inconnue → SUPERVISOR, type inconnu → EXTERNAL_MANUAL
 * (aucune exécution automatique), suivis inconnus → null.
 */
export function toRecommendation(row: RecommendationRow): Recommendation {
  return {
    id: row.id,
    siteId: row.siteId,
    source: pick<RecommendationSource>(RECOMMENDATION_SOURCES, row.source, "SUPERVISOR"),
    sourceRef: row.sourceRef,
    fingerprint: row.fingerprint,
    title: row.title,
    detail: row.detail,
    rationale: row.rationale,
    pageUrl: row.pageUrl,
    priority: pick<RecommendationPriority>(RECOMMENDATION_PRIORITIES, row.priority, "MEDIUM"),
    effort: pick<RecommendationEffort>(RECOMMENDATION_EFFORTS, row.effort, "MEDIUM"),
    kind: pick<RecommendationKind>(RECOMMENDATION_KINDS, row.kind, "EXTERNAL_MANUAL"),
    status: pick<RecommendationStatus>(RECOMMENDATION_STATUSES, row.status, "PROPOSED"),
    claudeRunId: row.claudeRunId,
    prUrl: row.prUrl,
    prNumber: row.prNumber,
    prState: pickOrNull<PrState>(PR_STATES, row.prState),
    ciState: pickOrNull<CiState>(CI_STATES, row.ciState),
    integrationState: pickOrNull<IntegrationState>(INTEGRATION_STATES, row.integrationState),
    previewUrl: row.previewUrl,
    integrationBranch: row.integrationBranch,
    lastError: row.lastError,
    dismissReason: row.dismissReason,
    seenCount: row.seenCount,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text);

const isUniqueViolation = (err: unknown): boolean => (err as { code?: string } | null)?.code === "P2002";

// ── Dépôt d'une recommandation ───────────────────────────────

const cleanTitle = (title: string): string => clip(title.trim() || "Sans titre", TITLE_MAX_CHARS);

/** Champs de contenu d'une candidate : seuls ceux fournis (hors titre, toujours présent) sont écrits lors d'un rafraîchissement. */
function contentOf(c: RecommendationCandidate): Prisma.SeoRecommendationUncheckedUpdateManyInput {
  const data: Prisma.SeoRecommendationUncheckedUpdateManyInput = { title: cleanTitle(c.title) };
  if (c.detail !== undefined) data.detail = clip(c.detail, DETAIL_MAX_CHARS);
  if (c.rationale !== undefined) data.rationale = clip(c.rationale, RATIONALE_MAX_CHARS);
  if (c.pageUrl !== undefined) data.pageUrl = c.pageUrl;
  if (c.sourceRef !== undefined) data.sourceRef = c.sourceRef;
  if (c.priority !== undefined) data.priority = c.priority;
  if (c.effort !== undefined) data.effort = c.effort;
  return data;
}

/**
 * Dépose une recommandation. Empreinte = fingerprintOf({ siteId, source, key }).
 * - Absente : création au statut PROPOSED (priorité et effort MEDIUM, type CODE par défaut).
 * - Présente : seenCount + 1 et lastSeenAt = now TOUJOURS. Le texte, la priorité, l'effort, la page et sourceRef ne sont rafraîchis
 *   que pour PROPOSED et RESOLVED (REFRESHABLE_STATUSES). Une recommandation RESOLVED (source disparue) est ROUVERTE en PROPOSED
 *   (`reopened`) ; DISMISSED, DONE et MERGED (CLOSED_STATUSES) et les statuts en cours ne changent jamais de statut.
 * Sûr en cas de concurrence : une course sur l'unicité (siteId, fingerprint) retombe sur la mise à jour.
 */
export async function upsertRecommendation(
  c: RecommendationCandidate,
  now: Date = new Date(),
): Promise<{ recommendation: Recommendation; created: boolean; reopened: boolean }> {
  const fingerprint = fingerprintOf({ siteId: c.siteId, source: c.source, key: c.key });
  const where = { siteId_fingerprint: { siteId: c.siteId, fingerprint } };

  const existing = await prisma.seoRecommendation.findUnique({ where });
  if (!existing) {
    try {
      const row = await prisma.seoRecommendation.create({
        data: {
          siteId: c.siteId,
          source: c.source,
          sourceRef: c.sourceRef ?? null,
          fingerprint,
          title: cleanTitle(c.title),
          detail: clip(c.detail ?? "", DETAIL_MAX_CHARS),
          rationale: clip(c.rationale ?? "", RATIONALE_MAX_CHARS),
          pageUrl: c.pageUrl ?? null,
          priority: c.priority ?? "MEDIUM",
          effort: c.effort ?? "MEDIUM",
          kind: c.kind ?? "CODE",
          status: "PROPOSED",
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
      return { recommendation: toRecommendation(row), created: true, reopened: false };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Course perdue : une autre écriture a créé la ligne entre-temps, on retombe sur la mise à jour.
    }
  } else if (oneOf(REFRESHABLE_STATUSES, existing.status)) {
    const reopen = existing.status === "RESOLVED";
    // Le statut lu est aussi dans la clause where : si la ligne a été décidée entre-temps, rien n'est rouvert ni réécrit.
    const refreshed = await prisma.seoRecommendation.updateMany({
      where: { id: existing.id, status: existing.status },
      data: { ...contentOf(c), ...(reopen ? { status: "PROPOSED" } : {}), seenCount: { increment: 1 }, lastSeenAt: now },
    });
    if (refreshed.count > 0) {
      const row = await prisma.seoRecommendation.findUniqueOrThrow({ where: { id: existing.id } });
      return { recommendation: toRecommendation(row), created: false, reopened: reopen };
    }
  }

  const row = await prisma.seoRecommendation.update({ where, data: { seenCount: { increment: 1 }, lastSeenAt: now } });
  return { recommendation: toRecommendation(row), created: false, reopened: false };
}

// ── Lecture ──────────────────────────────────────────────────

export async function getRecommendation(id: string): Promise<Recommendation | null> {
  const row = await prisma.seoRecommendation.findUnique({ where: { id } });
  return row ? toRecommendation(row) : null;
}

export interface RecommendationFilter {
  /** Absent : tous les sites. Tableau vide fourni : aucun résultat (et non « tous »). Idem pour les autres listes. */
  siteIds?: readonly string[];
  statuses?: readonly RecommendationStatus[];
  priorities?: readonly RecommendationPriority[];
  kinds?: readonly RecommendationKind[];
  sources?: readonly RecommendationSource[];
  /** Sous-chaîne sur le titre, le détail et l'adresse de la page (insensible à la casse pour les lettres non accentuées). */
  search?: string;
  /** 50 par défaut, 200 au plus. */
  limit?: number;
  offset?: number;
  /** « priority » : HIGH, MEDIUM, LOW puis lastSeenAt décroissant (défaut) ; « recent » : lastSeenAt décroissant. */
  sort?: "priority" | "recent";
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

function whereOf(f: RecommendationFilter): Prisma.SeoRecommendationWhereInput {
  const where: Prisma.SeoRecommendationWhereInput = {};
  if (f.siteIds) where.siteId = { in: [...f.siteIds] };
  if (f.statuses) where.status = { in: [...f.statuses] };
  if (f.priorities) where.priority = { in: [...f.priorities] };
  if (f.kinds) where.kind = { in: [...f.kinds] };
  if (f.sources) where.source = { in: [...f.sources] };
  const search = f.search?.trim();
  if (search) {
    where.OR = [{ title: { contains: search } }, { detail: { contains: search } }, { pageUrl: { contains: search } }];
  }
  return where;
}

/**
 * Liste filtrée et paginée. `total` = nombre de lignes avant pagination.
 * Tri « priority » : en SQLite l'ordre alphabétique des chaînes (HIGH, LOW, MEDIUM) n'est pas l'ordre voulu ; on lit donc les
 * trois colonnes utiles de TOUTES les lignes retenues, on trie sémantiquement, on pagine, puis on charge la page par identifiants.
 */
export async function listRecommendations(filter: RecommendationFilter = {}): Promise<{ items: Recommendation[]; total: number }> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(filter.limit ?? DEFAULT_LIMIT)));
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const sort = filter.sort ?? "priority";
  if (
    filter.siteIds?.length === 0 ||
    filter.statuses?.length === 0 ||
    filter.priorities?.length === 0 ||
    filter.kinds?.length === 0 ||
    filter.sources?.length === 0
  ) {
    return { items: [], total: 0 };
  }
  const where = whereOf(filter);

  if (sort === "recent") {
    const [rows, total] = await Promise.all([
      prisma.seoRecommendation.findMany({ where, orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }], skip: offset, take: limit }),
      prisma.seoRecommendation.count({ where }),
    ]);
    return { items: rows.map(toRecommendation), total };
  }

  const keys = await prisma.seoRecommendation.findMany({ where, select: { id: true, priority: true, lastSeenAt: true } });
  keys.sort(
    (a, b) =>
      (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) ||
      b.lastSeenAt.getTime() - a.lastSeenAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const pageIds = keys.slice(offset, offset + limit).map((k) => k.id);
  if (pageIds.length === 0) return { items: [], total: keys.length };
  const rows = await prisma.seoRecommendation.findMany({ where: { id: { in: pageIds } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items = pageIds.flatMap((id) => {
    const row = byId.get(id);
    return row ? [toRecommendation(row)] : [];
  });
  return { items, total: keys.length };
}

/** Nombre de recommandations par statut (tous les statuts présents, 0 par défaut). `siteIds` absent : tous les sites ; vide : rien. */
export async function countByStatus(siteIds?: readonly string[]): Promise<Record<RecommendationStatus, number>> {
  const counts = Object.fromEntries(RECOMMENDATION_STATUSES.map((s) => [s, 0])) as Record<RecommendationStatus, number>;
  if (siteIds?.length === 0) return counts;
  const groups = await prisma.seoRecommendation.groupBy({
    by: ["status"],
    where: siteIds ? { siteId: { in: [...siteIds] } } : {},
    _count: { _all: true },
  });
  for (const g of groups) {
    if (oneOf(RECOMMENDATION_STATUSES, g.status)) counts[g.status] += g._count._all;
  }
  return counts;
}

// ── Décisions et déplacements ────────────────────────────────

/** Champs de suivi qu'un déplacement de statut peut écrire en même temps. */
export interface MoveExtra {
  lastError?: string | null;
  claudeRunId?: string | null;
  prUrl?: string | null;
  prNumber?: number | null;
  prState?: PrState | null;
  ciState?: CiState | null;
  integrationState?: IntegrationState | null;
  previewUrl?: string | null;
  integrationBranch?: string | null;
  /** Motif de rejet (masqué puis borné à DISMISS_REASON_MAX_CHARS). */
  dismissReason?: string | null;
}

function assertTracking(extra: { prState?: string | null; ciState?: string | null; integrationState?: string | null }): void {
  if (extra.prState != null && !oneOf(PR_STATES, extra.prState)) throw new ValeurRecommandationInvalide("prState", extra.prState);
  if (extra.ciState != null && !oneOf(CI_STATES, extra.ciState)) throw new ValeurRecommandationInvalide("ciState", extra.ciState);
  if (extra.integrationState != null && !oneOf(INTEGRATION_STATES, extra.integrationState)) {
    throw new ValeurRecommandationInvalide("integrationState", extra.integrationState);
  }
}

function trackingData(extra: MoveExtra): Prisma.SeoRecommendationUncheckedUpdateManyInput {
  const data: Prisma.SeoRecommendationUncheckedUpdateManyInput = {};
  if (extra.lastError !== undefined) data.lastError = extra.lastError === null ? null : maskAndClip(extra.lastError, ERRORS_MAX_CHARS);
  if (extra.claudeRunId !== undefined) data.claudeRunId = extra.claudeRunId;
  if (extra.prUrl !== undefined) data.prUrl = extra.prUrl;
  if (extra.prNumber !== undefined) data.prNumber = extra.prNumber;
  if (extra.prState !== undefined) data.prState = extra.prState;
  if (extra.ciState !== undefined) data.ciState = extra.ciState;
  if (extra.integrationState !== undefined) data.integrationState = extra.integrationState;
  if (extra.previewUrl !== undefined) data.previewUrl = extra.previewUrl;
  if (extra.integrationBranch !== undefined) data.integrationBranch = extra.integrationBranch;
  if (extra.dismissReason !== undefined) {
    const reason = extra.dismissReason === null ? "" : maskAndClip(extra.dismissReason.trim(), DISMISS_REASON_MAX_CHARS);
    data.dismissReason = reason === "" ? null : reason;
  }
  return data;
}

/**
 * Déplace une recommandation vers un nouveau statut. La transition est validée par `transition()` (TransitionRefusee remonte,
 * rien n'est écrit) puis écrite avec un contrôle optimiste : si le statut courant n'est plus celui lu, rien n'est écrit et
 * `StatutModifieEntreTemps` est levée.
 */
export async function moveRecommendation(
  id: string,
  vers: RecommendationStatus,
  extra: MoveExtra = {},
  now: Date = new Date(),
): Promise<Recommendation> {
  assertTracking(extra);
  const row = await prisma.seoRecommendation.findUnique({ where: { id } });
  if (!row) throw new RecommendationIntrouvable(id);
  const patch = transition(toRecommendation(row), vers, now);
  // Une recommandation rouverte n'a plus de motif de rejet.
  const tracking = trackingData(vers === "PROPOSED" ? { ...extra, dismissReason: null } : extra);
  const result = await prisma.seoRecommendation.updateMany({
    where: { id, status: row.status },
    data: { ...tracking, status: patch.status, ...(patch.decidedAt ? { decidedAt: patch.decidedAt } : {}) },
  });
  if (result.count === 0) {
    const still = await prisma.seoRecommendation.findUnique({ where: { id }, select: { id: true } });
    if (!still) throw new RecommendationIntrouvable(id);
    throw new StatutModifieEntreTemps();
  }
  const updated = await prisma.seoRecommendation.findUnique({ where: { id } });
  if (!updated) throw new RecommendationIntrouvable(id);
  return toRecommendation(updated);
}

/** PROPOSED → APPROVED (decidedAt posé). */
export const approveRecommendation = (id: string, now?: Date) => moveRecommendation(id, "APPROVED", {}, now);

/** Vers DISMISSED (decidedAt posé), depuis tout statut où le cycle de vie le permet ; `reason` facultatif (500 caractères au plus). */
export const dismissRecommendation = (id: string, opts: { reason?: string | null; now?: Date } = {}) =>
  moveRecommendation(id, "DISMISSED", opts.reason !== undefined ? { dismissReason: opts.reason } : {}, opts.now);

/** DISMISSED → PROPOSED (rouverture à la main ; le motif de rejet est effacé). */
export const reopenRecommendation = (id: string, now?: Date) => moveRecommendation(id, "PROPOSED", {}, now);

/**
 * PROPOSED → RESOLVED : la source a disparu (problème corrigé, alerte résolue). Automatique : `decidedAt` n'est pas posé.
 * Un nouveau dépôt de la même situation rouvre la recommandation (voir `upsertRecommendation`).
 */
export const resolveRecommendation = (id: string, now?: Date) => moveRecommendation(id, "RESOLVED", {}, now);

/** Passe en FAILED avec le message d'erreur masqué (secrets) puis borné à ERRORS_MAX_CHARS. */
export const markFailed = (id: string, error: string, now?: Date) => moveRecommendation(id, "FAILED", { lastError: error }, now);

// ── Liens (sans changement de statut) ────────────────────────

async function patchTracking(id: string, data: Prisma.SeoRecommendationUncheckedUpdateManyInput): Promise<Recommendation> {
  const result = await prisma.seoRecommendation.updateMany({ where: { id }, data });
  if (result.count === 0) throw new RecommendationIntrouvable(id);
  const row = await prisma.seoRecommendation.findUnique({ where: { id } });
  if (!row) throw new RecommendationIntrouvable(id);
  return toRecommendation(row);
}

/** Rattache le run Claude qui exécute la recommandation. */
export const linkClaudeRun = (id: string, claudeRunId: string | null) => patchTracking(id, { claudeRunId });

/** Enregistre la pull request (et son suivi) ; `prState` et `ciState` ne sont écrits que s'ils sont fournis. */
export async function linkPullRequest(
  id: string,
  pr: { prUrl: string; prNumber: number; prState?: PrState | null; ciState?: CiState | null },
): Promise<Recommendation> {
  assertTracking(pr);
  if (!Number.isInteger(pr.prNumber) || pr.prNumber <= 0) throw new ValeurRecommandationInvalide("prNumber", pr.prNumber);
  return patchTracking(id, {
    prUrl: pr.prUrl,
    prNumber: pr.prNumber,
    ...(pr.prState !== undefined ? { prState: pr.prState } : {}),
    ...(pr.ciState !== undefined ? { ciState: pr.ciState } : {}),
  });
}

/** Enregistre l'état d'intégration (et l'adresse du site de test et la branche d'intégration si fournies). */
export async function setIntegration(
  id: string,
  integ: { integrationState: IntegrationState | null; previewUrl?: string | null; integrationBranch?: string | null },
): Promise<Recommendation> {
  assertTracking(integ);
  const branch = integ.integrationBranch === undefined ? undefined : integ.integrationBranch === null ? null : clip(integ.integrationBranch.trim(), 200) || null;
  return patchTracking(id, {
    integrationState: integ.integrationState,
    ...(integ.previewUrl !== undefined ? { previewUrl: integ.previewUrl } : {}),
    ...(branch !== undefined ? { integrationBranch: branch } : {}),
  });
}

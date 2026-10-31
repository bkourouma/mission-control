import { prisma } from "@/lib/db";
import { maskAndClip } from "../superviseur/masque";
import { RecommendationIntrouvable } from "../superviseur/store";
import {
  ATTENTION_REASONS,
  DEPLOY_STATES,
  POST_DEPLOY_STATES,
  ROLLBACK_STATES,
  VERIFIER_REASON_CODES,
  VERIFY_STATES,
  VERIFY_VERDICTS,
  AUTOPILOT_RULES,
  type AttentionReason,
  type AutopilotRecommendationState,
  type PostDeployResult,
  type SiteBaselineSnapshot,
  type VerifierReason,
} from "./types";
import type { AutopilotRecState as StateRow } from "@/generated/prisma/client";

/**
 * État automatique d'une recommandation (table AutopilotRecState) : approbation, vérification, fusion, déploiement, contrôle en ligne,
 * retour arrière, attente d'une personne. Les textes libres sont masqués et bornés ; les objets sont stockés en JSON (lus avec tolérance).
 */

const URL_MAX = 500;
const SHA_MAX = 80;
const REASON_MESSAGE_MAX = 500;
const JSON_MAX = 40_000;

export type RecStatePatch = Partial<Omit<AutopilotRecommendationState, "recommendationId" | "createdAt" | "updatedAt">>;

function isIn<T extends string>(list: readonly T[], value: string | null): T | null {
  return value !== null && (list as readonly string[]).includes(value) ? (value as T) : null;
}

function readJson<T>(raw: string | null, guard: (v: unknown) => v is T): T | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return guard(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function toState(r: StateRow): AutopilotRecommendationState {
  const reasons = readJson(r.verifyReasons, (v): v is VerifierReason[] => Array.isArray(v) && v.every((x) => isObject(x) && typeof x.message === "string"));
  return {
    recommendationId: r.recommendationId,
    approvedBy: r.approvedBy === "USER" || r.approvedBy === "AUTOPILOT" ? r.approvedBy : null,
    approvalRule: isIn(AUTOPILOT_RULES, r.approvalRule),
    verifyState: isIn(VERIFY_STATES, r.verifyState),
    verifyVerdict: isIn(VERIFY_VERDICTS, r.verifyVerdict),
    verifyReasons: reasons ? reasons.map((x) => ({ ...x, code: isIn(VERIFIER_REASON_CODES, String(x.code)) ?? "OTHER" })) : null,
    verifyRunId: r.verifyRunId,
    verifyAttempts: r.verifyAttempts,
    verifyCostUsd: r.verifyCostUsd,
    verifiedHeadSha: r.verifiedHeadSha,
    verifiedAt: r.verifiedAt,
    baselineSnapshot: readJson(r.baselineSnapshot, (v): v is SiteBaselineSnapshot => isObject(v) && Array.isArray(v.pages)),
    mergedBy: r.mergedBy === "USER" || r.mergedBy === "AUTOPILOT" ? r.mergedBy : null,
    mergedAt: r.mergedAt,
    mergeCommitSha: r.mergeCommitSha,
    deployState: isIn(DEPLOY_STATES, r.deployState),
    deployStartedAt: r.deployStartedAt,
    deployFinishedAt: r.deployFinishedAt,
    deployRunUrl: r.deployRunUrl,
    postDeployState: isIn(POST_DEPLOY_STATES, r.postDeployState),
    postDeployResult: readJson(r.postDeployResult, (v): v is PostDeployResult => isObject(v) && typeof v.ok === "boolean" && Array.isArray(v.findings)),
    postDeployAt: r.postDeployAt,
    rollbackState: isIn(ROLLBACK_STATES, r.rollbackState),
    rollbackPrNumber: r.rollbackPrNumber,
    rollbackPrUrl: r.rollbackPrUrl,
    rollbackAt: r.rollbackAt,
    attentionReason: isIn(ATTENTION_REASONS, r.attentionReason),
    attentionAt: r.attentionAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function getRecState(recommendationId: string): Promise<AutopilotRecommendationState | null> {
  const row = await prisma.autopilotRecState.findUnique({ where: { recommendationId } });
  return row ? toState(row) : null;
}

const clip = (v: string | null | undefined, max: number): string | null | undefined => (typeof v === "string" ? maskAndClip(v, max) : v);

/** Sérialise en JSON masqué ; au-delà de la borne, le JSON serait coupé donc illisible : on refuse plutôt que de stocker un texte cassé. */
function toJson(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const text = maskAndClip(JSON.stringify(v), JSON_MAX + 1);
  return text.length > JSON_MAX ? null : text;
}

function rowData(patch: RecStatePatch) {
  const data: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    if (value !== undefined) data[key] = value;
  };
  set("approvedBy", patch.approvedBy);
  set("approvalRule", patch.approvalRule);
  set("verifyState", patch.verifyState);
  set("verifyVerdict", patch.verifyVerdict);
  if (patch.verifyReasons !== undefined) {
    set(
      "verifyReasons",
      patch.verifyReasons === null
        ? null
        : toJson(
            patch.verifyReasons.map((r) => ({
              ...r,
              message: maskAndClip(r.message, REASON_MESSAGE_MAX),
              ...(r.file !== undefined ? { file: maskAndClip(r.file, 300) } : {}),
            })),
          ),
    );
  }
  set("verifyRunId", patch.verifyRunId);
  set("verifyAttempts", patch.verifyAttempts);
  set("verifyCostUsd", patch.verifyCostUsd);
  set("verifiedHeadSha", clip(patch.verifiedHeadSha, SHA_MAX));
  set("verifiedAt", patch.verifiedAt);
  if (patch.baselineSnapshot !== undefined) set("baselineSnapshot", toJson(patch.baselineSnapshot));
  set("mergedBy", patch.mergedBy);
  set("mergedAt", patch.mergedAt);
  set("mergeCommitSha", clip(patch.mergeCommitSha, SHA_MAX));
  set("deployState", patch.deployState);
  set("deployStartedAt", patch.deployStartedAt);
  set("deployFinishedAt", patch.deployFinishedAt);
  set("deployRunUrl", clip(patch.deployRunUrl, URL_MAX));
  set("postDeployState", patch.postDeployState);
  if (patch.postDeployResult !== undefined) set("postDeployResult", toJson(patch.postDeployResult));
  set("postDeployAt", patch.postDeployAt);
  set("rollbackState", patch.rollbackState);
  set("rollbackPrNumber", patch.rollbackPrNumber);
  set("rollbackPrUrl", clip(patch.rollbackPrUrl, URL_MAX));
  set("rollbackAt", patch.rollbackAt);
  set("attentionReason", patch.attentionReason);
  set("attentionAt", patch.attentionAt);
  return data;
}

export async function patchRecState(recommendationId: string, patch: RecStatePatch): Promise<AutopilotRecommendationState> {
  const reco = await prisma.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { id: true } });
  if (!reco) throw new RecommendationIntrouvable(recommendationId);
  const data = rowData(patch);
  const row = await prisma.autopilotRecState.upsert({ where: { recommendationId }, create: { recommendationId, ...data }, update: data });
  return toState(row);
}

// ── Attente d'une personne ───────────────────────────────────

/**
 * Pose la raison d'attente. Si la même raison est déjà posée, `attentionAt` ne bouge pas (pas de nouveau WhatsApp) et la fonction
 * renvoie faux ; vrai quand la raison est nouvelle ou différente.
 */
export async function setAttention(recommendationId: string, reason: AttentionReason, now: Date = new Date()): Promise<boolean> {
  const reco = await prisma.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { id: true } });
  if (!reco) throw new RecommendationIntrouvable(recommendationId);
  await prisma.autopilotRecState.upsert({ where: { recommendationId }, create: { recommendationId }, update: {} });
  // Atomique : seule une écriture qui change la raison réussit.
  const res = await prisma.autopilotRecState.updateMany({
    where: { recommendationId, OR: [{ attentionReason: null }, { attentionReason: { not: reason } }] },
    data: { attentionReason: reason, attentionAt: now },
  });
  return res.count > 0;
}

export async function clearAttention(recommendationId: string): Promise<void> {
  await prisma.autopilotRecState.updateMany({ where: { recommendationId, attentionReason: { not: null } }, data: { attentionReason: null, attentionAt: null } });
}

export interface AttentionItem {
  recommendationId: string;
  siteId: string;
  reason: AttentionReason;
  at: Date;
  title: string;
  prUrl: string | null;
}

export async function listAttention(opts: { since?: Date; siteId?: string } = {}): Promise<AttentionItem[]> {
  const rows = await prisma.autopilotRecState.findMany({
    where: {
      attentionReason: { not: null },
      ...(opts.since ? { attentionAt: { gte: opts.since } } : {}),
      ...(opts.siteId ? { recommendation: { siteId: opts.siteId } } : {}),
    },
    include: { recommendation: { select: { siteId: true, title: true, prUrl: true } } },
    orderBy: [{ attentionAt: "desc" }, { recommendationId: "desc" }],
  });
  const items: AttentionItem[] = [];
  for (const r of rows) {
    const reason = isIn(ATTENTION_REASONS, r.attentionReason);
    if (!reason || !r.attentionAt) continue;
    items.push({ recommendationId: r.recommendationId, siteId: r.recommendation.siteId, reason, at: r.attentionAt, title: r.recommendation.title, prUrl: r.recommendation.prUrl });
  }
  return items;
}

// ── Compteurs du jour ────────────────────────────────────────

/** Minuit UTC du jour de `now`. */
function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Recommandations du site approuvées par l'autopilote depuis minuit UTC. */
export async function countApprovalsToday(siteId: string, now: Date): Promise<number> {
  return prisma.autopilotRecState.count({
    where: { approvedBy: "AUTOPILOT", recommendation: { siteId, decidedAt: { gte: startOfUtcDay(now) } } },
  });
}

/** Fusions automatiques du site depuis minuit UTC. */
export async function countMergesToday(siteId: string, now: Date): Promise<number> {
  return prisma.autopilotRecState.count({
    where: { mergedBy: "AUTOPILOT", mergedAt: { gte: startOfUtcDay(now) }, recommendation: { siteId } },
  });
}

/**
 * Une fusion de l'autopilote est en cours sur le site : une recommandation CODE fusionnée n'est pas encore en ligne et contrôlée (statut MERGED ou
 * DEPLOYING), OU une intention de fusion n'est ni confirmée ni annulée (la fusion est peut-être déjà partie chez GitHub : statut READY_TO_MERGE ou
 * VERIFYING, commit de fusion inconnu). `excludeRecommendationId` écarte la recommandation examinée.
 */
export async function hasMergeInFlight(siteId: string, now: Date, excludeRecommendationId?: string): Promise<boolean> {
  void now; // signature commune des compteurs ; la condition ne dépend pas de la date
  const n = await prisma.autopilotRecState.count({
    where: {
      mergedBy: "AUTOPILOT",
      ...(excludeRecommendationId ? { recommendationId: { not: excludeRecommendationId } } : {}),
      OR: [
        { recommendation: { siteId, kind: "CODE", status: { in: ["MERGED", "DEPLOYING"] } } },
        { mergedAt: { not: null }, recommendation: { siteId, kind: "CODE", status: { in: ["READY_TO_MERGE", "VERIFYING"] } } },
      ],
    },
  });
  return n > 0;
}

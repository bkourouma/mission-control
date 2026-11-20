import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type {
  Prisma,
  PrismaClient,
  SeoCollectionJob,
} from "@/generated/prisma/client";

export const COLLECTION_KINDS = [
  "AI_VISIBILITY",
  "BACKLINKS",
  "AUDIT",
  "SPEED",
  "POSITIONS",
  "URL_INSPECTION",
  "PAGE_PROBE",
  "SITE_QUALIFICATION",
  "BUSINESS_EVENTS",
] as const;
export type CollectionKind = (typeof COLLECTION_KINDS)[number];
export const COLLECTION_ACTIVE = ["QUEUED", "RUNNING", "WAITING"];
export const COLLECTION_LEASE_MS = 10 * 60_000;
type QueueDb = Pick<PrismaClient, "seoCollectionJob" | "$transaction">;

/** The pre-call journal is authoritative even if a stage update was interrupted. */
function hasAmbiguousAiDispatch(
  job: Pick<SeoCollectionJob, "kind" | "stage" | "payload">,
): boolean {
  if (job.kind !== "AI_VISIBILITY") return false;
  if (job.stage === "DISPATCHING") return true;
  try {
    const payload: unknown = JSON.parse(job.payload);
    return (
      typeof payload === "object" &&
      payload !== null &&
      "pendingPair" in payload &&
      typeof payload.pendingPair === "string" &&
      payload.pendingPair.length > 0
    );
  } catch {
    // An unreadable journal is insufficient proof that the last paid call was acknowledged.
    return true;
  }
}

export interface EnqueueCollection {
  siteId: string;
  kind: CollectionKind;
  payload?: Record<string, unknown>;
  actionRunId?: string;
  recommendationId?: string;
  reservation?: {
    pool: "AI" | "DATAFORSEO";
    usd: number;
    remainingUsd: number;
  };
}

/** Must run inside the caller transaction when creating a domain run and its work item together. */
export async function enqueueInTransaction(
  tx: Prisma.TransactionClient,
  input: EnqueueCollection,
  now = new Date(),
) {
  const activeKey = `${input.siteId}:${input.kind}`;
  const existing = await tx.seoCollectionJob.findUnique({
    where: { activeKey },
  });
  if (existing) {
    if (
      input.kind === "URL_INSPECTION" &&
      JSON.parse(existing.payload).url !== input.payload?.url
    ) {
      throw new HttpError(
        409,
        "Une autre URL est déjà en cours d’inspection pour ce site. Attendez son résultat avant de lancer celle-ci.",
      );
    }
    if (input.actionRunId && input.actionRunId !== existing.actionRunId)
      throw new Error(
        "Une collecte de ce type est déjà en cours pour le site.",
      );
    return existing;
  }
  const reservation = input.reservation;
  const month = now.toISOString().slice(0, 7);
  if (reservation) {
    if (
      !Number.isFinite(reservation.usd) ||
      reservation.usd < 0 ||
      !Number.isFinite(reservation.remainingUsd)
    )
      throw new Error("Le budget de la collecte est illisible.");
    const held = await tx.seoCollectionJob.aggregate({
      where: {
        budgetPool: reservation.pool,
        budgetMonth: month,
        OR: [{ status: { in: COLLECTION_ACTIVE } }, { stage: "AMBIGUOUS" }],
      },
      _sum: { reservationUsd: true },
    });
    if (
      reservation.usd + (held._sum.reservationUsd ?? 0) >
      reservation.remainingUsd + 1e-9
    )
      throw new Error(
        "Le budget disponible est déjà réservé par d’autres collectes.",
      );
  }
  return tx.seoCollectionJob.create({
    data: {
      siteId: input.siteId,
      kind: input.kind,
      activeKey,
      payload: JSON.stringify(input.payload ?? {}),
      actionRunId: input.actionRunId,
      recommendationId: input.recommendationId,
      reservationUsd: reservation?.usd ?? 0,
      budgetPool: reservation?.pool,
      budgetMonth: reservation ? month : null,
      availableAt: now,
    },
  });
}

export async function enqueueCollection(
  input: EnqueueCollection,
  db: QueueDb = prisma,
  now = new Date(),
) {
  return db.$transaction((tx) => enqueueInTransaction(tx, input, now));
}

/** Compare-and-set prevents two workers from claiming the same lease or reviving a cancelled job. */
export async function claimCollection(
  db: QueueDb = prisma,
  now = new Date(),
): Promise<SeoCollectionJob | null> {
  const eligible = {
    OR: [
      { status: { in: ["QUEUED", "WAITING"] }, availableAt: { lte: now } },
      { status: "RUNNING", leaseUntil: { lt: now } },
    ],
  };
  const rows = await db.seoCollectionJob.findMany({
    where: eligible,
    orderBy: { availableAt: "asc" },
    take: 8,
  });
  for (const row of rows) {
    // A provider may have billed before the worker crashed. Without a provider idempotency key,
    // an ambiguous paid request is reconciled from stored results, never blindly submitted again.
    if (
      row.status === "RUNNING" &&
      row.stage === "DISPATCHING" &&
      row.kind === "BACKLINKS"
    ) {
      await db.seoCollectionJob.updateMany({
        where: {
          id: row.id,
          status: "RUNNING",
          leaseToken: row.leaseToken,
          leaseUntil: { lt: now },
        },
        data: {
          status: "FAILED",
          stage: "AMBIGUOUS",
          error:
            "L’appel payant a été interrompu sans confirmation. Vérifiez le relevé fournisseur avant de relancer.",
          activeKey: null,
          leaseUntil: null,
          leaseToken: null,
          finishedAt: now,
        },
      });
      continue;
    }
    if (row.attempts >= row.maxAttempts && row.status !== "WAITING") {
      const ambiguous =
        row.stage === "AMBIGUOUS" || hasAmbiguousAiDispatch(row);
      await db.seoCollectionJob.updateMany({
        where: {
          id: row.id,
          status: row.status,
          leaseToken: row.leaseToken,
          stage: row.stage,
          payload: row.payload,
          ...eligible,
        },
        data: {
          status: "FAILED",
          activeKey: null,
          stage: ambiguous ? "AMBIGUOUS" : "FAILED",
          error: ambiguous
            ? "Tentatives épuisées après un appel payant non confirmé. La réservation est conservée. Vérifiez la facturation avant de relancer."
            : "Reprises épuisées après interruption.",
          finishedAt: now,
          leaseToken: null,
          leaseUntil: null,
        },
      });
      continue;
    }
    const token = randomUUID();
    const claimed = await db.seoCollectionJob.updateMany({
      where: {
        id: row.id,
        status: row.status,
        leaseToken: row.leaseToken,
        ...eligible,
      },
      data: {
        status: "RUNNING",
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + COLLECTION_LEASE_MS),
        heartbeatAt: now,
        ...(row.status === "WAITING" ? {} : { attempts: { increment: 1 } }),
      },
    });
    if (claimed.count)
      return db.seoCollectionJob.findUniqueOrThrow({ where: { id: row.id } });
  }
  return null;
}

export async function renewCollection(
  job: SeoCollectionJob,
  db: QueueDb = prisma,
  now = new Date(),
): Promise<boolean> {
  const r = await db.seoCollectionJob.updateMany({
    where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
    data: {
      heartbeatAt: now,
      leaseUntil: new Date(now.getTime() + COLLECTION_LEASE_MS),
    },
  });
  return r.count === 1;
}

export type CollectionResult = {
  status: "DONE" | "WAITING";
  stage: "MEASURED" | "REQUESTED" | "CACHED" | "UNAVAILABLE";
  result?: Record<string, unknown>;
  payload?: Record<string, unknown>;
};
export async function finishCollection(
  job: SeoCollectionJob,
  result: CollectionResult,
  db: QueueDb = prisma,
  now = new Date(),
): Promise<boolean> {
  const done = result.status === "DONE";
  const r = await db.seoCollectionJob.updateMany({
    where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
    data: {
      status: result.status,
      stage: result.stage,
      result: JSON.stringify(result.result ?? {}),
      ...(result.payload ? { payload: JSON.stringify(result.payload) } : {}),
      availableAt: new Date(now.getTime() + 60_000),
      leaseToken: null,
      leaseUntil: null,
      ...(done ? { activeKey: null, finishedAt: now } : {}),
      error: null,
    },
  });
  return r.count === 1;
}

export async function failCollection(
  job: SeoCollectionJob,
  db: QueueDb = prisma,
  now = new Date(),
) {
  const current = await db.seoCollectionJob.findUnique({
    where: { id: job.id },
  });
  const ambiguous =
    (job.kind === "BACKLINKS" && current?.stage === "DISPATCHING") ||
    current?.stage === "AMBIGUOUS" ||
    (current ? hasAmbiguousAiDispatch(current) : false);
  const exhausted = job.attempts >= job.maxAttempts || ambiguous;
  return db.seoCollectionJob.updateMany({
    where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
    data: {
      status: exhausted ? "FAILED" : "QUEUED",
      stage: ambiguous ? "AMBIGUOUS" : exhausted ? "FAILED" : job.stage,
      error: ambiguous
        ? "Appel payant sans confirmation. Vérifiez le fournisseur avant une nouvelle demande."
        : exhausted
          ? "La collecte a échoué après trois tentatives. Vérifiez la connexion et le budget."
          : "Collecte interrompue, reprise planifiée.",
      availableAt: new Date(
        now.getTime() + Math.min(3_600_000, 60_000 * 2 ** job.attempts),
      ),
      leaseToken: null,
      leaseUntil: null,
      ...(exhausted ? { activeKey: null, finishedAt: now } : {}),
    },
  });
}

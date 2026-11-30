import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { getSiteReadiness, READINESS_TTL_MS } from "./qualification";
import type { PullRequestLive } from "../autopilote/types";

export const capabilitySchema = z.enum([
  "CODE",
  "WORDPRESS_PUBLISH",
  "DETERMINISTIC_METADATA",
]);
export type SiteCapability = z.infer<typeof capabilitySchema>;
export const capabilityInputSchema = z.object({
  capability: capabilitySchema,
  enabled: z.boolean(),
  maxFiles: z.number().int().min(1).max(10).default(5),
  maxChangedLines: z.number().int().min(1).max(500).default(150),
});

export async function getSiteCapabilities(siteId: string) {
  return prisma.seoCapability.findMany({ where: { siteId } });
}

export async function saveSiteCapability(siteId: string, input: unknown, now = new Date()) {
  const data = capabilityInputSchema.parse(input);
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site || site.archivedAt)
    throw new HttpError(409, "Site absent ou archivé");
  if (data.enabled) await assertReadiness(siteId, data.capability, now);
  return prisma.seoCapability.upsert({
    where: { siteId_capability: { siteId, capability: data.capability } },
    create: { siteId, ...data },
    update: data,
  });
}

async function assertReadiness(
  siteId: string,
  capability: SiteCapability,
  now = new Date(),
) {
  const ready = await getSiteReadiness(siteId);
  if (
    !ready ||
    now.getTime() - ready.checkedAt.getTime() > READINESS_TTL_MS ||
    ready.checkedAt > now
  )
    throw new HttpError(409, "Qualification du site absente ou périmée");
  if (capability === "WORDPRESS_PUBLISH") {
    const connections = JSON.parse(ready.connections) as Record<
      string,
      unknown
    >;
    if (connections.wordpress !== true)
      throw new HttpError(409, "Connexion WordPress non vérifiée");
  } else if (
    !ready.chainSha ||
    ready.chainSha !== ready.headSha ||
    !ready.chainVerifiedAt ||
    JSON.parse(ready.blockers).length
  ) {
    throw new HttpError(
      409,
      "Qualification incomplète : build, tests et déploiement réussi sur le SHA courant requis",
    );
  }
}

export async function assertSiteCapability(
  siteId: string,
  capability: SiteCapability,
  now = new Date(),
) {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { archivedAt: true },
  });
  if (!site || site.archivedAt)
    throw new HttpError(409, "Site absent ou archivé");
  const policy = await prisma.seoCapability.findUnique({
    where: { siteId_capability: { siteId, capability } },
  });
  if (!policy?.enabled)
    throw new HttpError(
      409,
      `Capacité ${capability} non autorisée pour ce site`,
    );
  await assertReadiness(siteId, capability, now);
  return policy;
}

export function capabilityExtentProblem(
  policy: {
    enabled: boolean;
    maxFiles: number;
    maxChangedLines: number;
  } | null,
  live: Pick<
    PullRequestLive,
    "files" | "changedFiles" | "changedLines" | "filesTruncated"
  >,
): string | null {
  if (!policy) return null;
  if (!policy.enabled) return "Capacité CODE suspendue pour ce site";
  if (live.filesTruncated || live.changedLines === undefined)
    return "Ampleur du changement non vérifiable";
  if (
    Math.max(live.files.length, live.changedFiles ?? 0) > policy.maxFiles ||
    live.changedLines > policy.maxChangedLines
  )
    return `Changement au-delà de la capacité du site (${policy.maxFiles} fichiers, ${policy.maxChangedLines} lignes maximum)`;
  return null;
}

export async function capabilityExtentBlock(
  siteId: string,
  live: Pick<
    PullRequestLive,
    "files" | "changedFiles" | "changedLines" | "filesTruncated"
  >,
  now = new Date(),
) {
  const policy = await prisma.seoCapability.findUnique({
    where: { siteId_capability: { siteId, capability: "CODE" } },
  });
  if (policy) {
    try {
      await assertSiteCapability(siteId, "CODE", now);
    } catch (error) {
      return error instanceof HttpError
        ? error.message
        : "Qualification du site illisible";
    }
  }
  return capabilityExtentProblem(policy, live);
}

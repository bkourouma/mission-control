import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { createHash } from "node:crypto";

export const businessFactSchema = z.object({
  id: z.string().optional(),
  kind: z.enum([
    "OFFER",
    "PRICE",
    "FEATURE",
    "MARKET",
    "REFERENCE",
    "FORBIDDEN",
  ]),
  statement: z.string().trim().min(3).max(2000),
  source: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .refine(
      (value) =>
        /^https:\/\//.test(value) ||
        /^base\/(?!.*(?:\.\.|[<>\r\n])).+/.test(value),
      "URL HTTPS ou chemin base/ requis",
    ),
  validated: z.boolean().default(false),
  reviewAt: z.coerce.date(),
});

export async function listBusinessFacts(siteId: string) {
  return prisma.seoBusinessFact.findMany({
    where: { siteId },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
}

export async function saveBusinessFact(
  siteId: string,
  input: unknown,
  now = new Date(),
) {
  const data = businessFactSchema.parse(input);
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { archivedAt: true },
  });
  if (!site || site.archivedAt)
    throw new HttpError(409, "Site absent ou archivé");
  if (data.reviewAt <= now)
    throw new HttpError(422, "La prochaine révision doit être dans le futur");
  const stored = {
    kind: data.kind,
    statement: data.statement,
    source: data.source,
    reviewAt: data.reviewAt,
    validatedAt: data.validated ? now : null,
  };
  if (!data.id)
    return prisma.seoBusinessFact.create({ data: { siteId, ...stored } });
  const previous = await prisma.seoBusinessFact.findFirst({
    where: { siteId, id: data.id },
  });
  if (!previous) throw new HttpError(404, "Fait métier introuvable");
  return prisma.seoBusinessFact.update({
    where: { id: previous.id },
    data: stored,
  });
}

export async function getValidatedBusinessFacts(
  siteId: string,
  now = new Date(),
) {
  return prisma.seoBusinessFact.findMany({
    where: {
      siteId,
      validatedAt: { not: null, lte: now },
      reviewAt: { gt: now },
    },
    orderBy: { id: "asc" },
    take: 100,
  });
}

/** Données structurées uniquement. Les cadres et consignes restent sous le contrôle de l'appelant. */
export async function buildBusinessKnowledgeBlock(
  siteId: string,
  now = new Date(),
): Promise<string> {
  const facts = await getValidatedBusinessFacts(siteId, now);
  return JSON.stringify(
    facts.map((fact) => ({
      id: fact.id,
      kind: fact.kind,
      statement: fact.statement,
      source: fact.source,
      reviewedAt: fact.validatedAt?.toISOString(),
      reviewDue: fact.reviewAt.toISOString(),
    })),
  );
}

export async function getVerifierBusinessSources(
  siteId: string,
  now = new Date(),
) {
  const facts = await getValidatedBusinessFacts(siteId, now);
  return facts.map((fact) => ({
    reference: `knowledge/${fact.id}/${createHash("sha256")
      .update(
        JSON.stringify([
          fact.kind,
          fact.statement,
          fact.source,
          fact.reviewAt.toISOString(),
        ]),
      )
      .digest("hex")}`,
    kind: fact.kind,
    statement: fact.statement,
    provenance: fact.source,
  }));
}

/** Le verdict ne reste valable que tant que ses preuves métier utilisées sont valides. */
export async function verificationKnowledgeProblem(
  recommendationId: string,
  siteId: string,
  now = new Date(),
): Promise<string | null> {
  const state = await prisma.autopilotRecState.findUnique({
    where: { recommendationId },
    select: { verifyRunId: true },
  });
  if (!state?.verifyRunId) return null; // anciens verdicts fondés uniquement sur base/
  const run = await prisma.claudeRun.findUnique({
    where: { id: state.verifyRunId },
    select: { body: true, report: true },
  });
  if (!run) return "Le rapport de vérification est introuvable";
  let recorded: string[];
  let recordedForbidden: string[];
  try {
    const body = JSON.parse(run.body ?? "{}");
    recorded = Array.isArray(body.knowledgeSources)
      ? body.knowledgeSources.filter(
          (item: unknown): item is string => typeof item === "string",
        )
      : [];
    recordedForbidden = Array.isArray(body.knowledgeForbiddenSources)
      ? body.knowledgeForbiddenSources.filter(
          (item: unknown): item is string => typeof item === "string",
        )
      : [];
  } catch {
    return "Les sources du verdict sont illisibles";
  }
  const currentFacts = await getVerifierBusinessSources(siteId, now);
  if (
    currentFacts.some(
      (fact) =>
        fact.kind === "FORBIDDEN" &&
        !recordedForbidden.includes(fact.reference),
    )
  ) {
    return "Une interdiction métier a été ajoutée ou modifiée après la préparation de la revue : nouvelle vérification requise";
  }
  if (!recorded.length) return null;
  const current = currentFacts
    .filter((fact) => fact.kind !== "FORBIDDEN")
    .map((fact) => fact.reference);
  const { parseVerifierReport } = await import("../autopilote/verificateur");
  const report = parseVerifierReport(
    typeof run.report === "string" ? run.report : JSON.stringify(run.report),
    current.filter((reference) => recorded.includes(reference)),
  );
  return report?.verdict === "OK"
    ? null
    : "Une preuve métier utilisée par le vérificateur a changé ou a été révoquée";
}

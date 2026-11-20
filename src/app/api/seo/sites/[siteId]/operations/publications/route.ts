import { z } from "zod";
import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { prisma } from "@/lib/db";
import {
  publishValidatedWordPress,
  rollbackWordPressPublication,
} from "@/lib/seo/operations/publication";
import { getEditorialDecision } from "@/lib/seo/operations/editorial";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ siteId: string }> };
const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("PUBLISH"),
    documentId: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("ROLLBACK"),
    publicationId: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("PLAN"),
    keyword: z.string().trim().min(2).max(200),
  }),
]);

async function requireSite(siteId: string) {
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site || site.archivedAt)
    throw new HttpError(404, "Site actif introuvable");
}

export const GET = apiHandler(async (_req: Request, context: Context) => {
  const { siteId } = await context.params;
  await requireSite(siteId);
  return Response.json({
    publications: await prisma.seoPublication.findMany({
      where: { siteId },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
  });
});
export const POST = apiHandler(async (request: Request, context: Context) => {
  const { siteId } = await context.params;
  await requireSite(siteId);
  const input = inputSchema.parse(
    await readBoundedJson(request, { maxBytes: 16_384 }),
  );
  if (input.action === "PUBLISH")
    return Response.json(
      await publishValidatedWordPress(siteId, input.documentId),
    );
  if (input.action === "ROLLBACK")
    return Response.json(
      await rollbackWordPressPublication(siteId, input.publicationId),
    );
  return Response.json(await getEditorialDecision(siteId, input.keyword));
});

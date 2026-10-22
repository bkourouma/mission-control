import type { NextRequest } from "next/server";
import { listVersions, saveVersion } from "@/lib/seo/writing/documents";
import { json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { saveVersionSchema } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/versions">;

/** Historique du document, version la plus récente d'abord (sans contenu). */
export const GET = writingHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  return json({ versions: await listVersions(site.id, docId) });
});

/** Enregistre une version horodatée ; le document prend ce contenu. */
export const POST = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const input = await readBody(req, saveVersionSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  return json(await saveVersion(site.id, docId, input), 201);
});

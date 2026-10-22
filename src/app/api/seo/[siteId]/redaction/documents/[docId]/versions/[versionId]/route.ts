import type { NextRequest } from "next/server";
import { getVersion } from "@/lib/seo/writing/documents";
import { json, loadSite, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Une version avec son contenu. */
export const GET = writingHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId]">) => {
  const { siteId, docId, versionId } = await ctx.params;
  const site = await loadSite(siteId);
  return json({ version: await getVersion(site.id, docId, versionId) });
});

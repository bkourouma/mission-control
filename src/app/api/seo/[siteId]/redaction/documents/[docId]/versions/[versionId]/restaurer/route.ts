import type { NextRequest } from "next/server";
import { restoreVersion } from "@/lib/seo/writing/documents";
import { json, loadSite, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Remet une ancienne version dans le document et crée une nouvelle version (l'historique n'est pas réécrit). */
export const POST = writingHandler(
  async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/versions/[versionId]/restaurer">) => {
    const { siteId, docId, versionId } = await ctx.params;
    const site = await loadSite(siteId);
    return json(await restoreVersion(site.id, docId, versionId));
  },
);

import type { NextRequest } from "next/server";
import { pageScanHandler } from "@/lib/seo/page-originality/errors";
import { cancelPageScan } from "@/lib/seo/page-originality/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Annule une analyse en cours (409 `scan_finished` si elle est terminée). Réponse : `{ scan }`. */
export const POST = pageScanHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/originalite-pages/[scanId]/annuler">) => {
  const { siteId, scanId } = await ctx.params;
  return json({ scan: await cancelPageScan(siteId, scanId) });
});

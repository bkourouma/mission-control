import type { NextRequest } from "next/server";
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { json, loadSite } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * SQUELETTE (phase 3, lot 0) : réécriture anti-reprise, corps `{ runId, passageIndexes, maxCostUsd }` → `RewriteResult`.
 * Le lot 1 le remplit (ordre des contrôles : 404 site / texte / relevé, 409 site inactif, 409 `run_stale`, 400 indices invalides ou
 * plus de `REWRITE_MAX_PASSAGES`, 503 IA non configurée, 402 plafond, 409 `cost_changed`). Rien n'est stocké côté serveur.
 * En attendant : 404 si le site n'existe pas, puis 501.
 */
export const POST = originalityHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture">) => {
  const { siteId } = await ctx.params;
  await loadSite(siteId);
  return json({ error: "La réécriture anti-reprise n'est pas encore disponible.", code: "not_implemented" }, 501);
});

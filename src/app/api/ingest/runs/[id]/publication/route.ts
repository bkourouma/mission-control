import { requireIngestToken } from "@/lib/auth";
import { apiHandler } from "@/lib/http";
import { reportPublication } from "@/lib/seo-audits";

export const dynamic = "force-dynamic";

/**
 * Rapport d'une analyse SEO réussie, à verser dans le dépôt du site  (Authorization: Bearer <INGEST_TOKEN>)
 *
 *  GET → {"publication":null} si le site n'est relié à aucun dépôt, sinon
 *        {"publication":{"repo":"proprietaire/depot","defaultBranch":"main"|null,"dir":"docs/seo/rapports",
 *          "fileName":"2026-10-17-analyse-seo.md","markdown":"…","readme":"…","title":"…","body":"…"}}
 *  Le relais l'écrit sur une branche claude/seo-rapport-…, ouvre une pull request et la rapporte (prUrl) avec POST /api/ingest/runs/:id.
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/ingest/runs/[id]/publication">) => {
  requireIngestToken(req);
  const { id } = await ctx.params;
  return Response.json({ publication: await reportPublication(id) });
});

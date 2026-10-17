import { apiHandler } from "@/lib/http";
import { reportMarkdown } from "@/lib/seo-audits";

export const dynamic = "force-dynamic";

/** Rapport d'une analyse SEO en Markdown, à télécharger (« 2026-10-17-analyse-seo-exemple.com.md »). */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/runs/[id]/markdown">) => {
  const { id } = await ctx.params;
  const md = await reportMarkdown(id);
  const name = md.siteDomain ? md.fileName.replace(/\.md$/, `-${md.siteDomain.replace(/[^A-Za-z0-9.-]/g, "")}.md`) : md.fileName;
  return new Response(md.markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
});

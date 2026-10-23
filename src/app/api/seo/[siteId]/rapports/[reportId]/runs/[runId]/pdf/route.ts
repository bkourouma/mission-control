import { apiHandler } from "@/lib/http";
import { readRunPdf } from "@/lib/seo/reports/produce";

export const dynamic = "force-dynamic";

/** Nom ASCII sûr pour `filename=` (le nom complet, accents compris, passe par `filename*`). */
function asciiName(name: string): string {
  const folded = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "");
  return folded || "rapport.pdf";
}

/** Contenu du PDF en téléchargement. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/rapports/[reportId]/runs/[runId]/pdf">) => {
  const { siteId, reportId, runId } = await ctx.params;
  const { data, filename } = await readRunPdf(siteId, reportId, runId);
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${asciiName(filename)}"; filename*=UTF-8''${encoded}`,
      "Content-Length": String(data.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

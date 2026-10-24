import { csvResponse } from "@/app/api/seo/[siteId]/audit/export/csv";
import { HttpError } from "@/lib/http";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { buildExport } from "@/lib/seo/ai-visibility/service";

export const dynamic = "force-dynamic";

/** CSV des réponses d'un relevé (`?releve=<id>`) ou, à défaut, du dernier relevé qui en a. Refus : 400 paramètre invalide, 404 site ou relevé inconnus. */
export const GET = visibilityHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/export">) => {
  const { siteId } = await ctx.params;
  const releve = new URL(req.url).searchParams.get("releve");
  if (releve !== null && (releve.length === 0 || releve.length > 64)) throw new HttpError(400, "Identifiant de relevé invalide.");
  const { csv, filename, truncated } = await buildExport(siteId, releve ?? undefined);
  return csvResponse(csv, filename, truncated);
});

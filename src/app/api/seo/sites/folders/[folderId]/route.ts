import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { deleteFolder, renameFolder } from "@/lib/seo/sites";
import { folderNameSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Renomme un dossier. */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/sites/folders/[folderId]">) => {
  const { folderId } = await ctx.params;
  const { name } = folderNameSchema.parse(await readJson(req));
  return Response.json(await renameFolder(folderId, name));
});

/** Supprime un dossier (ses sites passent dans « Sans dossier »). */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/sites/folders/[folderId]">) => {
  const { folderId } = await ctx.params;
  await deleteFolder(folderId);
  return new Response(null, { status: 204 });
});

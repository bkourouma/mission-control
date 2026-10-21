import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { reorderFolders } from "@/lib/seo/sites";
import { folderOrderSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Réordonne les dossiers ({"ids":[…]} dans le nouvel ordre). */
export const PUT = apiHandler(async (req: NextRequest) => {
  const { ids } = folderOrderSchema.parse(await readJson(req));
  return Response.json(await reorderFolders(ids));
});

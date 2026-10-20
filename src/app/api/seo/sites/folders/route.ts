import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { createFolder, listFolders } from "@/lib/seo/sites";
import { folderNameSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Les dossiers, dans l'ordre d'affichage. */
export const GET = apiHandler(async () => Response.json(await listFolders()));

/** Crée un dossier ({"name":"…"}). */
export const POST = apiHandler(async (req: NextRequest) => {
  const { name } = folderNameSchema.parse(await readJson(req));
  return Response.json(await createFolder(name), { status: 201 });
});

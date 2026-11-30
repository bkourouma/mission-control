import { devisAction } from "@/lib/seo/superviseur/centre/lanceurs";
import { devisQuerySchema } from "@/lib/seo/superviseur/centre/schemas";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/** Devis d'une action pour un site : `?actionId=&siteId=`. Ne dépense rien. */
export const GET = superviseurHandler(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const { actionId, siteId } = devisQuerySchema.parse({ actionId: params.get("actionId") ?? undefined, siteId: params.get("siteId") ?? undefined });
  return json(await devisAction(actionId, siteId));
});

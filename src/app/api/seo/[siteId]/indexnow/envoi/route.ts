import { z } from "zod";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { jsonNoStore } from "@/lib/seo/audit/score-route";
import { submitIndexNow } from "@/lib/seo/indexnow/service";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ urls: z.array(z.string().max(2048, "Une adresse est trop longue.")).max(1000, "Trop d'adresses dans la demande.") });

/**
 * Envoie des adresses à IndexNow : `{ urls: string[] }` (1 à 100). Réponse : `IndexNowSendResult` (200 même si IndexNow refuse :
 * le résultat dit `ok: false`). 400 adresses invalides, 404 site inconnu, 409 sans clé ou site archivé.
 */
export const POST = apiHandler(async (req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  const parsed = bodySchema.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Liste d'adresses invalide.");
  return jsonNoStore(await submitIndexNow(siteId, parsed.data.urls));
});

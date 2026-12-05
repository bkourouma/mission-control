import { z } from "zod";
import { apiHandler, HttpError } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { getBrandTerms, saveBrandTerms } from "@/lib/seo/gsc-brand-store";

export const dynamic = "force-dynamic";

const BODY_MAX_BYTES = 16 * 1024;

const bodySchema = z.object({ terms: z.array(z.string().max(200, "Un terme est trop long.")).max(40, "Trop de termes.") }).strict();

type Ctx = { params: Promise<{ siteId: string }> };

/** Termes de marque du site. Réponse : `{ brand }`. */
export const GET = apiHandler(async (_req: Request, { params }: Ctx) => {
  const { siteId } = await params;
  const brand = await getBrandTerms(siteId);
  if (!brand) throw new HttpError(404, "Site introuvable.");
  return jsonNoStore({ brand });
});

/** Remplace les termes de marque (liste vide = aucun terme). Corps : `{ terms: string[] }`. */
export const PUT = apiHandler(async (req: Request, { params }: Ctx) => {
  const { siteId } = await params;
  const { terms } = bodySchema.parse(await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const brand = await saveBrandTerms(siteId, terms);
  if (!brand) throw new HttpError(404, "Site introuvable.");
  return jsonNoStore({ brand });
});

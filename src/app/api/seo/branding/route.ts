import { apiHandler } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { getBranding, saveBranding } from "@/lib/seo/reports/branding";
import { brandingUpdateSchema } from "@/lib/seo/reports/types";

export const dynamic = "force-dynamic";

/** Plafond du corps : un logo de 300 Ko encodé en base64 pèse environ 400 Ko. */
const BODY_MAX_BYTES = 600 * 1024;

/** Logo et couleurs de la structure. Réponse : `{ branding }`, sans le contenu du logo (servi par `/logo`). */
export const GET = apiHandler(async () => {
  const { dto } = await getBranding();
  return jsonNoStore({ branding: dto });
});

/** Enregistre le nom, les couleurs et, au choix, un nouveau logo (objet), son retrait (null) ou rien (absent). */
export const PUT = apiHandler(async (req: Request) => {
  const input = brandingUpdateSchema.parse(await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const branding = await saveBranding(input);
  return jsonNoStore({ branding });
});

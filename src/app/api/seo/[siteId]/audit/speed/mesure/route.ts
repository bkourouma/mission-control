import { z } from "zod";
import { apiHandler, HttpError } from "@/lib/http";
import { requestSpeedMeasure } from "@/lib/seo/speed/measure";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ url: z.string().trim().min(1).max(2048).optional(), force: z.boolean().optional() }).strict();

/** Corps JSON optionnel : un corps vide signifie « toute la série du site ». */
async function readOptionalBody(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
}

/**
 * Lance « maintenant » les mesures PageSpeed d'un site (toute la série, ou une seule page avec `url`). La série se poursuit
 * en tâche de fond ; `planned` ne compte que les couples à mesurer (`alreadyMeasured` : déjà mesurés aujourd'hui, sautés) ; `force` remplace les mesures du jour (10 par jour et par site au plus, compteur en mémoire).
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/speed/mesure">) => {
  const { siteId } = await ctx.params;
  const parsed = bodySchema.safeParse(await readOptionalBody(req));
  if (!parsed.success) throw new HttpError(400, "Paramètres invalides : « url » (texte) et « force » (booléen) sont les seuls champs acceptés.");
  const result = await requestSpeedMeasure(siteId, parsed.data);
  if (result.status === "refused") throw new HttpError(result.code, result.message);
  if (result.status === "nothing") {
    return Response.json(
      { started: false, planned: 0, alreadyMeasured: result.alreadyMeasured, message: result.message, forceLimit: result.forceLimit },
      { status: 200 },
    );
  }
  return Response.json({ started: true, planned: result.planned, alreadyMeasured: result.alreadyMeasured, forceLimit: result.forceLimit }, { status: 202 });
});

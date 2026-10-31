import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { loadGlobalPolicy, saveGlobalPolicy } from "@/lib/seo/autopilote/politique";
import { globalPolicyPatchSchema } from "@/lib/seo/autopilote/schemas";
import { AUCUN_REGLAGE, parsePatch, traduireErreurs } from "./erreurs";
import { diffFields, logPolicyChange } from "./journalisation";
import { buildGlobalResponse } from "./reponse";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Politique globale de l'autopilote, état général, état des fusions et résumé des sites. */
export const GET = apiHandler(async () => Response.json(await traduireErreurs(buildGlobalResponse), { headers: NO_STORE }));

/** Modifie la politique globale (corps partiel, au moins un champ). Réponse : même forme que le GET. */
export const PUT = apiHandler(async (req: Request) => {
  const patch = parsePatch(globalPolicyPatchSchema, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new HttpError(400, AUCUN_REGLAGE);
  const body = await traduireErreurs(async () => {
    const before = await loadGlobalPolicy();
    const after = await saveGlobalPolicy(patch, "USER");
    await logPolicyChange(diffFields(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, keys));
    return buildGlobalResponse();
  });
  return Response.json(body, { headers: NO_STORE });
});

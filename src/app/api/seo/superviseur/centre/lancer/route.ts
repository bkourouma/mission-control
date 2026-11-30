import { readJson } from "@/lib/http";
import { lancerAction } from "@/lib/seo/superviseur/centre/lanceurs";
import { lancerBodySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreLancerReponse } from "@/lib/seo/superviseur/centre/types";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/**
 * Lance une action pour 1 à 200 sites : `{ actionId, siteIds, maxCostUsd?, declencheur? }`. Le déclencheur est MANUEL par
 * défaut ou RELANCE ; `AUTO` est refusé par le schéma (réservé au tick du serveur). Réponse : un résultat par site.
 */
export const POST = superviseurHandler(async (req: Request) => {
  const body = lancerBodySchema.parse(await readJson(req));
  const resultats = await lancerAction({
    actionId: body.actionId,
    siteIds: [...new Set(body.siteIds)],
    ...(body.maxCostUsd !== undefined ? { maxCostUsd: body.maxCostUsd } : {}),
    declencheur: body.declencheur ?? "MANUEL",
  });
  return json({ resultats } satisfies CentreLancerReponse);
});

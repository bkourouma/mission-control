import { readJson } from "@/lib/http";
import { enregistrerRegle, listerRegles } from "@/lib/seo/superviseur/centre/automatisation";
import { regleBodySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreReglesReponse } from "@/lib/seo/superviseur/centre/types";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/** Règles d'automatisation (globales et par site). */
export const GET = superviseurHandler(async () => json({ regles: await listerRegles() } satisfies CentreReglesReponse));

/** Crée ou met à jour une règle : `{ siteId (null = tous), actionId, active, intervalleHeures, maxCostUsd?, relanceAuto, maxRelances }`. */
export const PUT = superviseurHandler(async (req: Request) => {
  const body = regleBodySchema.parse(await readJson(req));
  const regle = await enregistrerRegle({
    siteId: body.siteId,
    actionId: body.actionId,
    active: body.active,
    intervalleHeures: body.intervalleHeures,
    relanceAuto: body.relanceAuto,
    maxRelances: body.maxRelances,
    ...(body.maxCostUsd !== undefined ? { maxCostUsd: body.maxCostUsd } : {}),
  });
  return json({ regle });
});

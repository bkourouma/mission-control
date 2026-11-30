import { readJson } from "@/lib/http";
import { enregistrerRegle, listerRegles, supprimerRegle } from "@/lib/seo/superviseur/centre/automatisation";
import { regleSuppressionQuerySchema } from "@/lib/seo/superviseur/centre/automatisation-schemas";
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

/** Revient au comportement par défaut : `?actionId=&siteId=` (`siteId` absent ou `*` = règle globale). Sans règle enregistrée, ne fait rien. */
export const DELETE = superviseurHandler(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = regleSuppressionQuerySchema.parse({ actionId: params.get("actionId") ?? undefined, siteId: params.get("siteId") ?? undefined });
  const supprimee = await supprimerRegle(q.siteId, q.actionId);
  return json({ supprimee });
});

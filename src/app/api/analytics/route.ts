import { z } from "zod";
import { DEFAULT_RANGE, RANGES, type NotConfiguredDto } from "@/lib/analytics";
import { apiHandler } from "@/lib/http";
import { getOverview, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

const querySchema = z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) });

/**
 * Statistiques de visites de tous les sites (Umami) : visiteurs, pages vues, évolution, visiteurs en ce moment.
 * Le serveur parle à Umami avec son propre compte : l'identifiant ne parvient jamais au navigateur.
 */
export const GET = apiHandler(async (req: Request) => {
  const client = sharedClient();
  if (!client) return Response.json({ configured: false } satisfies NotConfiguredDto);
  const { range } = querySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return Response.json(await getOverview(client, range));
});

import { lireEtatCentre } from "@/lib/seo/superviseur/centre/etat";
import { etatQuerySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreEtatReponse } from "@/lib/seo/superviseur/centre/types";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";

export const dynamic = "force-dynamic";

/** État de chaque action pour chaque site : `?siteIds=a,b` (absent = tous). Lecture seule, aucune dépense. */
export const GET = superviseurHandler(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const { siteIds } = etatQuerySchema.parse({ siteIds: params.get("siteIds") ?? undefined });
  const etats = await lireEtatCentre(siteIds ? { siteIds } : undefined);
  return json({ etats } satisfies CentreEtatReponse);
});

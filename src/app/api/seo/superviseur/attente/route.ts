import { apiHandler } from "@/lib/http";
import { chargerAttente } from "./charger";

export const dynamic = "force-dynamic";

/** Pourquoi les recommandations APPROUVÉES n'avancent pas : réponse `AttenteDto` (voir `src/lib/seo/superviseur/attente.ts`). */
export const GET = apiHandler(async () => {
  const body = await chargerAttente();
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
});

import { chatHandler, fluxChat } from "@/lib/seo/chat/http";
import { executerDecision, preparerDecision } from "@/lib/seo/chat/moteur";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Confirme l'écriture proposée par le superviseur : l'outil s'exécute UNE fois, puis la suite de la réponse arrive en flux
 * (`tool_start`, `tool_end`, puis `message_start`, `delta`…, `done` ; ou `done` avec `awaitingConfirmation` si d'autres appels attendent). Aucun corps.
 * Erreurs AVANT le flux, en JSON `{ error, code }` : 404 (conversation ou appel inconnu), 409 (déjà traité), 410 (délai dépassé).
 */
export const POST = chatHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/appels/[appelId]/confirmer">) => {
  const { id, appelId } = await ctx.params;
  const prepare = await preparerDecision(id, appelId, "CONFIRMER");
  return fluxChat(req, (sse) => executerDecision(prepare, (evenement) => sse.emit(evenement), { signal: sse.signal }));
});

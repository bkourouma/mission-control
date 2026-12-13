import { chatHandler, fluxChat, corpsMessageSchema, lireCorps } from "@/lib/seo/chat/http";
import { abandonnerEnvoi, executerEnvoi, preparerEnvoi } from "@/lib/seo/chat/moteur";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Envoie un message à la discussion et renvoie la réponse du superviseur en flux (événements de `evenements.ts`).
 * Corps `{ contenu }`. Erreurs AVANT le flux, en JSON `{ error, code }` : 400 (corps ou message invalide), 402 (plafond atteint),
 * 404 (conversation inconnue), 409 (réponse déjà en cours, y compris deux envois simultanés ; conversation archivée), 503 (IA non configurée).
 * La fermeture de la connexion annule le travail (`signal`).
 */
export const POST = chatHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/messages">) => {
  const { id } = await ctx.params;
  const { contenu } = await lireCorps(req, corpsMessageSchema);
  const prepare = await preparerEnvoi(id, contenu);
  // `preparerEnvoi` a réservé le verrou du fil : `executerEnvoi` le libère toujours ; si le flux ne peut même pas être créé, on le libère ici.
  try {
    return fluxChat(req, (sse) => executerEnvoi(prepare, (evenement) => sse.emit(evenement), { signal: sse.signal }));
  } catch (erreur) {
    abandonnerEnvoi(prepare);
    throw erreur;
  }
});

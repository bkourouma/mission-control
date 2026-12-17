import {
  chatHandler,
  conversationEnJson,
  corpsModificationConversationSchema,
  json,
  lireCorps,
  messageAvecAppelsEnJson,
  reponseErreur,
} from "@/lib/seo/chat/http";
import { listerPiecesJointes } from "@/lib/seo/chat/pieces-jointes/service";
import { trouverOutil } from "@/lib/seo/chat/outils/registre";
import {
  archiverConversation,
  lireConversation,
  listerAppelsOutil,
  listerMessages,
  renommerConversation,
  supprimerConversation,
} from "@/lib/seo/chat/store";

export const dynamic = "force-dynamic";

/** Libellé français de l'outil d'après le registre ; repli sur le nom technique si l'outil n'existe plus. */
const libelleOutil = (nom: string): string => trouverOutil(nom)?.libelle ?? nom;

const introuvable = () => reponseErreur(404, "Conversation introuvable.", "INTROUVABLE");

/**
 * Une conversation du chat avec le superviseur SEO.
 * `GET` : `{ conversation, messages }` (messages dans l'ordre chronologique, chacun avec ses `appels` triés par rang, portant `label` : libellé de l'outil) ; 404 si inconnue.
 * `PATCH` corps `{ titre?, archivee? }` : `{ conversation }` ; corps sans champ ou titre vide : 400 ; 404.
 * `DELETE` : `{ ok: true }` ; 404 si inconnue.
 */
export const GET = chatHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]">) => {
  const { id } = await ctx.params;
  const conversation = await lireConversation(id);
  if (!conversation) return introuvable();
  const messages = await listerMessages(id);
  const appels = await Promise.all(messages.map((m) => (m.role === "ASSISTANT" ? listerAppelsOutil(m.id) : Promise.resolve([]))));
  const pieces = (await listerPiecesJointes(id)).filter((p) => p.messageId !== null);
  return json({
    conversation: conversationEnJson(conversation),
    messages: messages.map((m, i) => ({ ...messageAvecAppelsEnJson(m, appels[i], libelleOutil), piecesJointes: pieces.filter((p) => p.messageId === m.id) })),
  });
});

export const PATCH = chatHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]">) => {
  const { id } = await ctx.params;
  const corps = await lireCorps(req, corpsModificationConversationSchema);
  let conversation = await lireConversation(id);
  if (!conversation) return introuvable();
  if (corps.titre !== undefined) conversation = await renommerConversation(id, corps.titre);
  if (conversation && corps.archivee !== undefined) conversation = await archiverConversation(id, corps.archivee);
  if (!conversation) return introuvable();
  return json({ conversation: conversationEnJson(conversation) });
});

export const DELETE = chatHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]">) => {
  const { id } = await ctx.params;
  if (!(await supprimerConversation(id))) return introuvable();
  return json({ ok: true });
});

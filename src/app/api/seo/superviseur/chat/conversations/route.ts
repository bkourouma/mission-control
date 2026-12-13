import { conversationEnJson, conversationListeEnJson, chatHandler, corpsCreationConversationSchema, json, lireCorps, lireParametresListe } from "@/lib/seo/chat/http";
import { conversationsAvecConfirmationEnAttente, creerConversation, listerConversations } from "@/lib/seo/chat/store";

export const dynamic = "force-dynamic";

/**
 * Conversations du chat avec le superviseur SEO.
 * `GET ?archivees=0|1&siteId=…` : `{ conversations }`, la plus récente en premier ; chacune porte `awaitingConfirmation` (au moins un appel
 * à confirmer non périmé, calculé par UNE requête groupée).
 * `POST` corps `{ titre?, siteId? }` : 201 `{ conversation }` ; site inconnu : 404 ; titre vide ou absent : titre par défaut.
 */
export const GET = chatHandler(async (req: Request) => {
  const conversations = await listerConversations(lireParametresListe(new URL(req.url)));
  const enAttente = await conversationsAvecConfirmationEnAttente(conversations.map((c) => c.id));
  return json({ conversations: conversations.map((c) => conversationListeEnJson(c, enAttente.has(c.id))) });
});

export const POST = chatHandler(async (req: Request) => {
  const corps = await lireCorps(req, corpsCreationConversationSchema, { facultatif: true });
  const conversation = await creerConversation({ titre: corps.titre ?? undefined, siteId: corps.siteId ?? null });
  return json({ conversation: conversationEnJson(conversation) }, 201);
});

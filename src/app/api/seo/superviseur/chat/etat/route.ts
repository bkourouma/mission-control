import { changerPlafondChat, chatHandler, corpsPlafondSchema, json, lireCorps, lireEtatChat } from "@/lib/seo/chat/http";

export const dynamic = "force-dynamic";

/**
 * État du chat avec le superviseur SEO : IA configurée, modèle, dépense du mois, plafond mensuel du chat.
 * `GET` : lecture. `PUT` corps `{ plafondUsd: number | null }` (null = valeur par défaut) : règle le plafond puis renvoie l'état ;
 * plafond invalide : 400. L'authentification est celle des routes SEO (garde `src/proxy.ts`).
 */
export const GET = chatHandler(async () => json(await lireEtatChat()));

export const PUT = chatHandler(async (req: Request) => {
  const { plafondUsd } = await lireCorps(req, corpsPlafondSchema);
  return json(await changerPlafondChat(plafondUsd));
});

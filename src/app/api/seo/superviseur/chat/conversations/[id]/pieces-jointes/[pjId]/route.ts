import { chatHandler, json, reponseErreur } from "@/lib/seo/chat/http";
import { lireContenuPieceJointe, lirePieceJointe, retirerPieceEnAttente } from "@/lib/seo/chat/pieces-jointes/service";

export const dynamic = "force-dynamic";

const introuvable = () => reponseErreur(404, "Pièce jointe introuvable.", "INTROUVABLE");

/** Forme `filename*` (RFC 5987) : tout caractère non sûr est codé en pourcentage. */
const encoder = (v: string) => encodeURIComponent(v).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Une pièce jointe d'une conversation du chat.
 * `GET` : le fichier, TOUJOURS en téléchargement (`attachment`, `nosniff`, `sandbox`), avec le type canonique enregistré ; 404 si la
 *   pièce n'est pas de cette conversation. `GET ?meta=1` : ses métadonnées seules (`{ pieceJointe }`).
 * `DELETE` : retire une pièce EN ATTENTE (non envoyée) ; 409 si elle appartient déjà à un message (sa suppression passe par le
 *   superviseur, avec confirmation) ; 404 si inconnue.
 */
export const GET = chatHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/pieces-jointes/[pjId]">) => {
  const { id, pjId } = await ctx.params;
  if (new URL(req.url).searchParams.get("meta") === "1") {
    const piece = await lirePieceJointe(id, pjId);
    return piece ? json({ pieceJointe: piece }) : introuvable();
  }
  const lu = await lireContenuPieceJointe(id, pjId);
  if (!lu) return introuvable();
  return new Response(new Uint8Array(lu.contenu), {
    headers: {
      "Content-Type": lu.piece.mime,
      "Content-Length": String(lu.contenu.length),
      "Content-Disposition": `attachment; filename="fichier"; filename*=UTF-8''${encoder(lu.piece.nom)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, no-store",
    },
  });
});

export const DELETE = chatHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/pieces-jointes/[pjId]">) => {
  const { id, pjId } = await ctx.params;
  const resultat = await retirerPieceEnAttente(id, pjId);
  if (resultat === "INTROUVABLE") return introuvable();
  if (resultat === "DEJA_ENVOYEE") return reponseErreur(409, "Ce fichier est déjà joint à un message envoyé.", "DEJA_ENVOYEE");
  return json({ ok: true });
});

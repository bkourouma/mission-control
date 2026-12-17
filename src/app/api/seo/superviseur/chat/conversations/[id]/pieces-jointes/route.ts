import { after } from "next/server";
import { HttpError } from "@/lib/http";
import { chatHandler, json, reponseErreur } from "@/lib/seo/chat/http";
import { lireReglagesPiecesJointes } from "@/lib/seo/chat/pieces-jointes/config";
import { extrairePiecesJointes } from "@/lib/seo/chat/pieces-jointes/extraction";
import { ajouterPieceJointe, listerPiecesJointes, type PieceJointeDto } from "@/lib/seo/chat/pieces-jointes/service";
import { lireConversation } from "@/lib/seo/chat/store";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Marge pour les en-têtes multipart et les champs (par fichier) en plus des octets du fichier lui-même. */
const MARGE_MULTIPART = 64 * 1024;

/**
 * Pièces jointes d'une conversation du chat avec le superviseur SEO.
 * `GET` : `{ piecesJointes, limites }` (métadonnées seulement : ni chemin de stockage ni texte extrait).
 * `POST` (multipart/form-data, champ `fichiers`, un ou plusieurs) : ajoute des fichiers EN ATTENTE (joints au prochain message).
 *   Réponse `{ piecesJointes, refus: [{ nom, code, message }] }` ; 201 si au moins un fichier est accepté, 400 si tous sont refusés
 *   (le type est vérifié sur le contenu : voir `pieces-jointes/detection.ts`), 413 si la requête dépasse les limites, 404 si la
 *   conversation est inconnue, 409 si elle est archivée.
 */
export const GET = chatHandler(async (_req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/pieces-jointes">) => {
  const { id } = await ctx.params;
  if (!(await lireConversation(id))) return reponseErreur(404, "Conversation introuvable.", "INTROUVABLE");
  const reglages = lireReglagesPiecesJointes();
  return json({
    piecesJointes: await listerPiecesJointes(id),
    limites: { tailleMaxOctets: reglages.tailleMaxOctets, fichiersMax: reglages.fichiersMaxParMessage },
  });
});

export const POST = chatHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/chat/conversations/[id]/pieces-jointes">) => {
  const { id } = await ctx.params;
  const conversation = await lireConversation(id);
  if (!conversation) return reponseErreur(404, "Conversation introuvable.", "INTROUVABLE");
  if (conversation.archivedAt) return reponseErreur(409, "Cette conversation est archivée.", "CONVERSATION_ARCHIVEE");

  const reglages = lireReglagesPiecesJointes();
  const plafondRequete = reglages.fichiersMaxParMessage * (reglages.tailleMaxOctets + MARGE_MULTIPART);
  const declare = Number(req.headers.get("content-length"));
  if (!/^multipart\/form-data/i.test(req.headers.get("content-type") ?? "")) {
    return reponseErreur(400, "Envoyez les fichiers en multipart/form-data (champ « fichiers »).", "VALIDATION");
  }
  if (Number.isFinite(declare) && declare > plafondRequete) {
    await req.body?.cancel().catch(() => undefined);
    throw new HttpError(413, "Envoi trop volumineux.");
  }

  const formulaire = await req.formData().catch(() => null);
  if (!formulaire) return reponseErreur(400, "Corps multipart illisible.", "VALIDATION");
  const fichiers = formulaire.getAll("fichiers").filter((v): v is File => typeof v !== "string");
  if (fichiers.length === 0) return reponseErreur(400, "Aucun fichier reçu (champ « fichiers »).", "VALIDATION");
  if (fichiers.length > reglages.fichiersMaxParMessage) {
    return reponseErreur(400, `Au plus ${reglages.fichiersMaxParMessage} fichiers par message.`, "VALIDATION");
  }

  const piecesJointes: PieceJointeDto[] = [];
  const refus: { nom: string; code: string; message: string }[] = [];
  for (const fichier of fichiers) {
    if (fichier.size > reglages.tailleMaxOctets) {
      refus.push({ nom: fichier.name, code: "TROP_GROS", message: `« ${fichier.name} » dépasse la taille maximale autorisée.` });
      continue;
    }
    const resultat = await ajouterPieceJointe({ conversationId: id, nom: fichier.name, contenu: Buffer.from(await fichier.arrayBuffer()) }, { reglages });
    if (resultat.ok) piecesJointes.push(resultat.piece);
    else refus.push({ nom: fichier.name, code: resultat.code, message: resultat.message });
  }
  // Le texte est extrait APRÈS la réponse : l'écran affiche d'abord les pastilles, puis relit leur état par la liste.
  if (piecesJointes.length > 0) {
    const ids = piecesJointes.map((p) => p.id);
    const travail = () => extrairePiecesJointes(ids).then(() => undefined);
    try {
      after(travail);
    } catch {
      void travail(); // hors requête Next (tests, scripts) : lancé sans attendre
    }
  }
  if (piecesJointes.length === 0) {
    return json({ error: refus[0]?.message ?? "Aucun fichier accepté.", code: "FICHIER_REFUSE", piecesJointes, refus }, 400);
  }
  return json({ piecesJointes, refus }, 201);
});

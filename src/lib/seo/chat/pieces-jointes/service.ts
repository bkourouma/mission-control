/**
 * Service des pièces jointes du chat : ajout (contrôles, antivirus, stockage, ligne en base), liste, lecture, retrait d'une pièce
 * en attente, rattachement au message envoyé.
 *
 * Règles :
 * - une pièce appartient à UNE conversation ; toute lecture, tout retrait et tout rattachement exigent l'identifiant de cette
 *   conversation (une pièce d'une autre conversation est « introuvable ») ;
 * - le contenu n'est JAMAIS exécuté ni interprété ici : seul le type réel est déterminé (`detection.ts`) ;
 * - ordre des contrôles : taille, type réel, nombre de pièces en attente, quota du site pour le mois, antivirus ; le fichier n'est
 *   écrit sur le disque qu'après tous les contrôles, et supprimé si la ligne n'a pas pu être créée ;
 * - le texte extrait ne sort JAMAIS d'ici vers l'écran (voir `versDto`) : il n'est lu que par les outils du superviseur, encadré
 *   comme donnée non fiable.
 */
import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { ErreurStoreChat } from "../store";
import { analyserAvecClamav, type VerdictAntivirus } from "./antivirus";
import { lireReglagesPiecesJointes, type ReglagesPiecesJointes } from "./config";
import { detecterFichier, nettoyerNom, type CodeRefusFichier } from "./detection";
import { ecrireFichier, lireFichier, nouveauCheminRelatif, supprimerFichier } from "./stockage";

export interface DepsPiecesJointes {
  prisma?: PrismaClient;
  maintenant?: () => Date;
  reglages?: ReglagesPiecesJointes;
  antivirus?: (contenu: Buffer, cible: ReglagesPiecesJointes["clamav"]) => Promise<VerdictAntivirus>;
}

async function clientDe(deps: DepsPiecesJointes): Promise<PrismaClient> {
  return deps.prisma ?? (await import("@/lib/db")).prisma;
}

export const STATUTS_EXTRACTION = ["EN_ATTENTE", "EN_COURS", "OK", "ECHEC", "REFUSE", "NON_EXTRAIT"] as const;
export type StatutExtraction = (typeof STATUTS_EXTRACTION)[number];

/** Ce que l'écran voit d'une pièce : ni chemin de stockage, ni texte extrait. */
export interface PieceJointeDto {
  id: string;
  conversationId: string;
  messageId: string | null;
  nom: string;
  mime: string;
  taille: number;
  hashSha256: string;
  statutExtraction: string;
  erreurExtraction: string | null;
  statutAntivirus: string;
  createdAt: string;
}

interface LignePiece {
  id: string;
  conversationId: string;
  messageId: string | null;
  nomOriginal: string;
  mime: string;
  taille: number;
  hashSha256: string;
  statutExtraction: string;
  erreurExtraction: string | null;
  statutAntivirus: string;
  createdAt: Date;
}

const SELECTION_DTO = {
  id: true,
  conversationId: true,
  messageId: true,
  nomOriginal: true,
  mime: true,
  taille: true,
  hashSha256: true,
  statutExtraction: true,
  erreurExtraction: true,
  statutAntivirus: true,
  createdAt: true,
} as const;

export function versDto(l: LignePiece): PieceJointeDto {
  return {
    id: l.id,
    conversationId: l.conversationId,
    messageId: l.messageId,
    nom: l.nomOriginal,
    mime: l.mime,
    taille: l.taille,
    hashSha256: l.hashSha256,
    statutExtraction: l.statutExtraction,
    erreurExtraction: l.erreurExtraction,
    statutAntivirus: l.statutAntivirus,
    createdAt: l.createdAt.toISOString(),
  };
}

export type ResultatAjout = { ok: true; piece: PieceJointeDto } | { ok: false; code: CodeRefusFichier; message: string };

const octets = (n: number) => (n >= 1024 * 1024 ? `${Math.round(n / (1024 * 1024))} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

function debutEtFinDeMois(d: Date): { debut: Date; fin: Date } {
  return { debut: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), fin: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
}

/** Ajoute un fichier en attente (non rattaché à un message) à la conversation. Ne lève que pour une conversation inconnue. */
export async function ajouterPieceJointe(
  entree: { conversationId: string; nom: string; contenu: Buffer },
  deps: DepsPiecesJointes = {},
): Promise<ResultatAjout> {
  const reglages = deps.reglages ?? lireReglagesPiecesJointes();
  const prisma = await clientDe(deps);
  const maintenant = deps.maintenant ? deps.maintenant() : new Date();
  const conversation = await prisma.seoChatConversation.findUnique({ where: { id: entree.conversationId }, select: { id: true, siteId: true } });
  if (!conversation) throw new ErreurStoreChat("CONVERSATION_INTROUVABLE", "Cette conversation n'existe pas.");

  const nom = nettoyerNom(entree.nom);
  if (entree.contenu.length > reglages.tailleMaxOctets) {
    return { ok: false, code: "TROP_GROS", message: `« ${nom} » dépasse la taille maximale de ${octets(reglages.tailleMaxOctets)}.` };
  }
  const detection = detecterFichier(entree.contenu, nom);
  if (!detection.ok) return { ok: false, code: detection.code, message: `« ${nom} » : ${detection.message}` };

  const enAttente = await prisma.seoChatAttachment.count({ where: { conversationId: conversation.id, messageId: null } });
  if (enAttente >= reglages.fichiersMaxParMessage) {
    return { ok: false, code: "TROP_DE_FICHIERS", message: `Au plus ${reglages.fichiersMaxParMessage} fichiers par message : retirez-en un avant d'en joindre un autre.` };
  }

  const { debut, fin } = debutEtFinDeMois(maintenant);
  const cumul = await prisma.seoChatAttachment.aggregate({
    where: { siteId: conversation.siteId, createdAt: { gte: debut, lt: fin } },
    _sum: { taille: true },
  });
  if ((cumul._sum.taille ?? 0) + entree.contenu.length > reglages.quotaSiteMoisOctets) {
    return { ok: false, code: "QUOTA_ATTEINT", message: `Le stockage de pièces jointes de ce mois est atteint (${octets(reglages.quotaSiteMoisOctets)} par site et par mois).` };
  }

  const verdict = await (deps.antivirus ?? analyserAvecClamav)(entree.contenu, reglages.clamav);
  if (verdict.statut === "INFECTE") {
    return { ok: false, code: "ANTIVIRUS", message: `« ${nom} » est refusé par l'antivirus.` };
  }
  if (verdict.statut === "INDISPONIBLE") {
    console.error(`[chat] antivirus indisponible : ${verdict.detail}`);
    return { ok: false, code: "ANTIVIRUS_INDISPONIBLE", message: "L'analyse antivirus est momentanément indisponible : réessayez dans un instant." };
  }

  const chemin = nouveauCheminRelatif(maintenant);
  await ecrireFichier(reglages.dossier, chemin, entree.contenu);
  const image = detection.type === "png" || detection.type === "jpeg";
  try {
    const ligne = await prisma.seoChatAttachment.create({
      data: {
        conversationId: conversation.id,
        siteId: conversation.siteId,
        nomOriginal: nom,
        mime: detection.mime,
        taille: entree.contenu.length,
        hashSha256: createHash("sha256").update(entree.contenu).digest("hex"),
        cheminStockage: chemin,
        statutExtraction: image && !reglages.ocr ? "NON_EXTRAIT" : "EN_ATTENTE",
        statutAntivirus: verdict.statut === "SAIN" ? "SAIN" : "NON_ANALYSE",
        createdAt: maintenant,
      },
      select: SELECTION_DTO,
    });
    return { ok: true, piece: versDto(ligne) };
  } catch (erreur) {
    await supprimerFichier(reglages.dossier, chemin);
    throw erreur;
  }
}

export async function listerPiecesJointes(conversationId: string, deps: DepsPiecesJointes = {}): Promise<PieceJointeDto[]> {
  const prisma = await clientDe(deps);
  const lignes = await prisma.seoChatAttachment.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: SELECTION_DTO,
  });
  return lignes.map(versDto);
}

/** Métadonnées d'une pièce de CETTE conversation, ou `null`. */
export async function lirePieceJointe(conversationId: string, id: string, deps: DepsPiecesJointes = {}): Promise<PieceJointeDto | null> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatAttachment.findFirst({ where: { id, conversationId }, select: SELECTION_DTO });
  return ligne ? versDto(ligne) : null;
}

/** Octets d'une pièce de CETTE conversation (pour le téléchargement), ou `null` si inconnue ou fichier disparu. */
export async function lireContenuPieceJointe(
  conversationId: string,
  id: string,
  deps: DepsPiecesJointes = {},
): Promise<{ piece: PieceJointeDto; contenu: Buffer } | null> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatAttachment.findFirst({ where: { id, conversationId }, select: { ...SELECTION_DTO, cheminStockage: true } });
  if (!ligne) return null;
  try {
    const contenu = await lireFichier((deps.reglages ?? lireReglagesPiecesJointes()).dossier, ligne.cheminStockage);
    return { piece: versDto(ligne), contenu };
  } catch {
    return null;
  }
}

export type ResultatRetrait = "RETIREE" | "INTROUVABLE" | "DEJA_ENVOYEE";

/** Retire une pièce EN ATTENTE (jamais celle d'un message envoyé : sa suppression passe par l'outil à confirmation). */
export async function retirerPieceEnAttente(conversationId: string, id: string, deps: DepsPiecesJointes = {}): Promise<ResultatRetrait> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatAttachment.findFirst({ where: { id, conversationId }, select: { id: true, messageId: true, cheminStockage: true } });
  if (!ligne) return "INTROUVABLE";
  if (ligne.messageId !== null) return "DEJA_ENVOYEE";
  const supprimees = await prisma.seoChatAttachment.deleteMany({ where: { id, conversationId, messageId: null } });
  if (supprimees.count === 0) return "DEJA_ENVOYEE";
  await supprimerFichier((deps.reglages ?? lireReglagesPiecesJointes()).dossier, ligne.cheminStockage);
  return "RETIREE";
}

/**
 * Contrôle, AVANT l'envoi d'un message, que les pièces citées existent, sont de cette conversation, sont encore en attente et ne
 * dépassent pas le nombre autorisé. Lève `ErreurStoreChat` (400 `VALIDATION`) sinon. Renvoie les identifiants sans doublon.
 */
export async function verifierPiecesAEnvoyer(conversationId: string, ids: readonly string[], deps: DepsPiecesJointes = {}): Promise<string[]> {
  const uniques = [...new Set(ids)];
  if (uniques.length === 0) return [];
  const reglages = deps.reglages ?? lireReglagesPiecesJointes();
  if (uniques.length > reglages.fichiersMaxParMessage) {
    throw new ErreurStoreChat("PIECES_JOINTES_INVALIDES", `Au plus ${reglages.fichiersMaxParMessage} fichiers par message.`);
  }
  const prisma = await clientDe(deps);
  const trouvees = await prisma.seoChatAttachment.count({ where: { id: { in: uniques }, conversationId, messageId: null } });
  if (trouvees !== uniques.length) {
    throw new ErreurStoreChat("PIECES_JOINTES_INVALIDES", "Un des fichiers joints n'existe plus ou a déjà été envoyé : rejoignez-le à nouveau.");
  }
  return uniques;
}

/** Rattache les pièces en attente au message envoyé (verrou optimiste : seules celles encore libres de cette conversation). */
export async function rattacherAuMessage(conversationId: string, messageId: string, ids: readonly string[], deps: DepsPiecesJointes = {}): Promise<number> {
  if (ids.length === 0) return 0;
  const prisma = await clientDe(deps);
  const r = await prisma.seoChatAttachment.updateMany({ where: { id: { in: [...ids] }, conversationId, messageId: null }, data: { messageId } });
  return r.count;
}

/** Supprime une pièce (ligne et fichier), envoyée ou non. Les contrôles d'accès sont faits par l'appelant (outil du chat). */
export async function supprimerPieceJointeParId(id: string, deps: DepsPiecesJointes = {}): Promise<boolean> {
  const prisma = await clientDe(deps);
  const ligne = await prisma.seoChatAttachment.findUnique({ where: { id }, select: { cheminStockage: true } });
  if (!ligne) return false;
  const r = await prisma.seoChatAttachment.deleteMany({ where: { id } });
  if (r.count > 0) await supprimerFichier((deps.reglages ?? lireReglagesPiecesJointes()).dossier, ligne.cheminStockage);
  return r.count > 0;
}

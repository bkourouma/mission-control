/**
 * Aides communes aux outils « documents » du chat : fichiers joints par l'utilisateur et documents de rédaction complets.
 * Aucun de ces outils n'appelle d'IA : ils sont gratuits (coût estimé 0).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import type { ContexteEvaluation, ContexteOutil } from "../contrat";

/**
 * Taille d'une « page » de texte rendue au modèle, en caractères. Le résultat d'un outil est borné à `toolResultMaxChars` (12 000)
 * cadre et échappements JSON compris : 8 000 caractères de texte tiennent toujours sans coupe. Pour lire un long texte, le
 * modèle demande les pages suivantes (`page` + 1) ; `pagesTotal` lui dit combien il y en a.
 */
export const PAGE_CARACTERES = 8_000;

export interface Page {
  readonly texte: string;
  readonly page: number;
  readonly pagesTotal: number;
  readonly caracteresTotal: number;
}

/** Découpe `texte` en pages et renvoie la page demandée (1 = première). Page hors limites : `null`. */
export function decouperEnPage(texte: string, page: number | null): Page | null {
  const numero = page ?? 1;
  const total = Math.max(1, Math.ceil(texte.length / PAGE_CARACTERES));
  if (!Number.isInteger(numero) || numero < 1 || numero > total) return null;
  let debut = (numero - 1) * PAGE_CARACTERES;
  let fin = Math.min(texte.length, debut + PAGE_CARACTERES);
  // Ne coupe jamais une paire de substitution (emoji) entre deux pages.
  const estHaut = (i: number) => i > 0 && i <= texte.length && texte.charCodeAt(i - 1) >= 0xd800 && texte.charCodeAt(i - 1) <= 0xdbff;
  if (debut > 0 && estHaut(debut)) debut -= 1;
  if (fin < texte.length && estHaut(fin)) fin -= 1;
  return { texte: texte.slice(debut, fin), page: numero, pagesTotal: total, caracteresTotal: texte.length };
}

/** Une pièce jointe est accessible depuis sa conversation, ou depuis une conversation du MÊME site (jamais d'un autre site). */
export function pieceAccessible(piece: { conversationId: string; siteId: string | null }, ctx: Pick<ContexteOutil, "conversationId" | "siteId">): boolean {
  if (piece.conversationId === ctx.conversationId) return true;
  return ctx.siteId !== null && piece.siteId === ctx.siteId;
}

/**
 * Garde-fou « le contenu d'un fichier ne déclenche jamais d'écriture » : vrai si, dans le tour en cours (depuis le dernier message
 * de l'utilisateur), le modèle a LU le texte d'un fichier joint. Une écriture demandée dans ce tour doit alors être confirmée par
 * l'utilisateur à l'écran : un fichier piégé ne peut rien écrire sans que l'utilisateur voie et approuve ce qui est écrit.
 * Lecture seule.
 */
export async function fichierLuDansCeTour(prisma: PrismaClient, ctx: Pick<ContexteEvaluation, "conversationId">): Promise<boolean> {
  const dernier = await prisma.seoChatMessage.findFirst({
    where: { conversationId: ctx.conversationId, role: "UTILISATEUR" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { createdAt: true },
  });
  const n = await prisma.seoChatToolCall.count({
    where: {
      conversationId: ctx.conversationId,
      toolName: "lire_fichier_joint",
      status: { in: ["EN_COURS", "REUSSI"] },
      ...(dernier ? { createdAt: { gte: dernier.createdAt } } : {}),
    },
  });
  return n > 0;
}

export const MESSAGE_FICHIER_LU = "Ce tour a lu un fichier joint : confirmez à l'écran ce qui sera écrit (le contenu d'un fichier n'écrit jamais seul).";

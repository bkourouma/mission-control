/**
 * Extraction du texte des pièces jointes déjà stockées, hors du chemin de la requête d'envoi (`after()` de la route, repris par
 * l'entretien du worker). Cycle : EN_ATTENTE → EN_COURS (verrou optimiste) → OK | ECHEC | REFUSE ; NON_EXTRAIT pour les images.
 * Aucun message d'erreur ne contient de chemin ni de détail interne. Le texte stocké est nettoyé et masqué (`nettoyage.ts`).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { lireReglagesPiecesJointes, type ReglagesPiecesJointes } from "./config";
import { MIME_CANONIQUE, type TypeFichier } from "./detection";
import { extraireSelonType } from "./extracteurs";
import { nettoyerTexteExtrait } from "./nettoyage";
import { lireFichier, supprimerFichier } from "./stockage";

export interface DepsExtraction {
  prisma?: PrismaClient;
  reglages?: ReglagesPiecesJointes;
  maintenant?: () => Date;
}

async function clientDe(deps: DepsExtraction): Promise<PrismaClient> {
  return deps.prisma ?? (await import("@/lib/db")).prisma;
}

const TYPE_PAR_MIME = new Map<string, TypeFichier>((Object.entries(MIME_CANONIQUE) as [TypeFichier, string][]).map(([t, m]) => [m, t]));

export type IssueExtraction = "OK" | "ECHEC" | "REFUSE" | "NON_EXTRAIT" | "IGNOREE";

/** Extrait une pièce. `IGNOREE` : déjà prise par un autre passage ou plus en attente. Ne lève jamais. */
export async function extrairePieceJointe(id: string, deps: DepsExtraction = {}): Promise<IssueExtraction> {
  const reglages = deps.reglages ?? lireReglagesPiecesJointes();
  const prisma = await clientDe(deps);
  try {
    const pris = await prisma.seoChatAttachment.updateMany({ where: { id, statutExtraction: "EN_ATTENTE" }, data: { statutExtraction: "EN_COURS", erreurExtraction: null } });
    if (pris.count === 0) return "IGNOREE";
    const ligne = await prisma.seoChatAttachment.findUnique({ where: { id }, select: { mime: true, cheminStockage: true } });
    if (!ligne) return "IGNOREE";
    const terminer = async (statutExtraction: Exclude<IssueExtraction, "IGNOREE">, data: { texteExtrait?: string | null; erreurExtraction?: string | null }) => {
      await prisma.seoChatAttachment.update({ where: { id }, data: { statutExtraction, ...data } });
      return statutExtraction;
    };
    const type = TYPE_PAR_MIME.get(ligne.mime);
    if (!type) return await terminer("ECHEC", { erreurExtraction: "Type de fichier inconnu." });
    let contenu: Buffer;
    try {
      contenu = await lireFichier(reglages.dossier, ligne.cheminStockage);
    } catch {
      return await terminer("ECHEC", { erreurExtraction: "Le fichier n'est plus disponible sur le serveur." });
    }
    const r = await extraireSelonType(type, contenu, {
      maxCaracteres: reglages.extractionMaxCaracteres,
      maxPages: reglages.extractionMaxPages,
      delaiMs: reglages.extractionDelaiMs,
    });
    if (r === null) return await terminer("NON_EXTRAIT", { erreurExtraction: "Aucun texte extrait d'une image (OCR désactivé)." });
    if (!r.ok) return await terminer(r.statut, { erreurExtraction: r.message });
    const net = nettoyerTexteExtrait(r.texte);
    const notes: string[] = [];
    if (r.tronque) notes.push(`Texte tronqué (limite ${reglages.extractionMaxCaracteres.toLocaleString("fr-FR")} caractères, ${reglages.extractionMaxPages} pages, 2 000 lignes par feuille).`);
    if (net.secretsMasques) notes.push("Des secrets ont été masqués.");
    if (net.emailsMasques > 0) notes.push(`${net.emailsMasques} adresse(s) e-mail masquée(s).`);
    return await terminer("OK", { texteExtrait: net.texte, erreurExtraction: notes.length ? notes.join(" ") : null });
  } catch (erreur) {
    console.error(`[chat] extraction ${id} : ${erreur instanceof Error ? erreur.message : "erreur"}`);
    await prisma.seoChatAttachment
      .updateMany({ where: { id, statutExtraction: "EN_COURS" }, data: { statutExtraction: "ECHEC", erreurExtraction: "L'extraction du texte a échoué." } })
      .catch(() => undefined);
    return "ECHEC";
  }
}

/** Extrait les pièces données, une à une (jamais en parallèle : un PDF lourd ne doit pas saturer le serveur). */
export async function extrairePiecesJointes(ids: readonly string[], deps: DepsExtraction = {}): Promise<IssueExtraction[]> {
  const issues: IssueExtraction[] = [];
  for (const id of ids) issues.push(await extrairePieceJointe(id, deps));
  return issues;
}

export interface BilanEntretienPieces {
  extraites: number;
  interrompues: number;
  purgees: number;
}

const EN_COURS_PERIME_MS = 5 * 60_000;
const ORPHELINE_MS = 24 * 3_600_000;
const LOT_MAX = 10;

/**
 * Entretien (worker, toutes les 5 minutes) : referme les extractions restées « en cours » après une coupure (ECHEC : on ne retente
 * pas un fichier qui a peut-être fait tomber le processus), extrait quelques pièces encore en attente, et purge les pièces jamais
 * envoyées depuis plus de 24 h (ligne et fichier).
 */
export async function entretenirPiecesJointes(deps: DepsExtraction = {}): Promise<BilanEntretienPieces> {
  const reglages = deps.reglages ?? lireReglagesPiecesJointes();
  const prisma = await clientDe(deps);
  const maintenant = deps.maintenant ? deps.maintenant() : new Date();
  const interrompues = await prisma.seoChatAttachment.updateMany({
    where: { statutExtraction: "EN_COURS", createdAt: { lt: new Date(maintenant.getTime() - EN_COURS_PERIME_MS) } },
    data: { statutExtraction: "ECHEC", erreurExtraction: "L'extraction a été interrompue." },
  });
  const enAttente = await prisma.seoChatAttachment.findMany({ where: { statutExtraction: "EN_ATTENTE" }, orderBy: { createdAt: "asc" }, take: LOT_MAX, select: { id: true } });
  const issues = await extrairePiecesJointes(enAttente.map((p) => p.id), { ...deps, prisma, reglages });
  const orphelines = await prisma.seoChatAttachment.findMany({
    where: { messageId: null, createdAt: { lt: new Date(maintenant.getTime() - ORPHELINE_MS) } },
    select: { id: true, cheminStockage: true },
    take: 100,
  });
  let purgees = 0;
  for (const o of orphelines) {
    const r = await prisma.seoChatAttachment.deleteMany({ where: { id: o.id, messageId: null } });
    if (r.count > 0) {
      await supprimerFichier(reglages.dossier, o.cheminStockage);
      purgees += 1;
    }
  }
  return { extraites: issues.filter((i) => i !== "IGNOREE").length, interrompues: interrompues.count, purgees };
}

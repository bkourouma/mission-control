/**
 * Logique pure des pièces jointes du chat (côté navigateur) : pastilles, états d'extraction, pré-contrôle des fichiers avant
 * envoi (le serveur refait tous les contrôles sur le contenu), repérage du lien d'un document créé par le superviseur.
 */

/** Pièce jointe telle que renvoyée par l'API (métadonnées seulement). */
export interface PieceJointeApi {
  id: string;
  conversationId: string;
  messageId: string | null;
  nom: string;
  mime: string;
  taille: number;
  statutExtraction: string;
  erreurExtraction: string | null;
  statutAntivirus: string;
  createdAt: string;
}

export interface LimitesPiecesJointes {
  tailleMaxOctets: number;
  fichiersMax: number;
}

export const LIMITES_PAR_DEFAUT: LimitesPiecesJointes = { tailleMaxOctets: 10 * 1024 * 1024, fichiersMax: 5 };

export const EXTENSIONS_ACCEPTEES = [".pdf", ".docx", ".txt", ".md", ".csv", ".xlsx", ".png", ".jpg", ".jpeg"] as const;
export const ACCEPT_ATTRIBUT = EXTENSIONS_ACCEPTEES.join(",");

export const LIBELLES_PIECES = {
  joindre: "Joindre un fichier",
  joindreAide: "PDF, DOCX, TXT, MD, CSV, XLSX, PNG ou JPG",
  joindreSansConversation: "Ouvrez ou créez une conversation pour joindre un fichier.",
  deposer: "Déposez vos fichiers ici pour les joindre",
  retirer: (nom: string) => `Retirer le fichier ${nom}`,
  liste: "Fichiers joints",
  envoiEnCours: "Envoi…",
  extractionEnAttente: "Lecture en cours…",
  extractionOk: "Prêt",
  extractionEchec: "Lecture impossible",
  extractionRefuse: "Fichier refusé",
  nonExtrait: "Image : contenu non lu",
  tropDeFichiers: (max: number) => `Au plus ${max} fichier${max > 1 ? "s" : ""} par message.`,
  tropGros: (nom: string, mo: number) => `« ${nom} » dépasse ${mo}\u00a0Mo.`,
  formatInconnu: (nom: string) => `« ${nom} » : format non accepté.`,
  echecEnvoi: "L'envoi du fichier a échoué.",
  documentCree: "Document",
  ouvrirDocument: "Ouvrir dans Rédaction",
} as const;

export function formaterTaille(octets: number): string {
  if (!Number.isFinite(octets) || octets < 0) return "";
  if (octets < 1024) return `${octets}\u00a0o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)}\u00a0Ko`;
  return `${(octets / (1024 * 1024)).toFixed(1).replace(".", ",")}\u00a0Mo`;
}

export type EtatPastille = "envoi" | "lecture" | "pret" | "echec" | "info";

/** État affiché d'une pastille : jamais la couleur seule (le libellé accompagne l'icône). */
export function etatPastille(p: Pick<PieceJointeApi, "statutExtraction">): { etat: EtatPastille; libelle: string } {
  switch (p.statutExtraction) {
    case "OK":
      return { etat: "pret", libelle: LIBELLES_PIECES.extractionOk };
    case "EN_ATTENTE":
    case "EN_COURS":
      return { etat: "lecture", libelle: LIBELLES_PIECES.extractionEnAttente };
    case "ECHEC":
      return { etat: "echec", libelle: LIBELLES_PIECES.extractionEchec };
    case "REFUSE":
      return { etat: "echec", libelle: LIBELLES_PIECES.extractionRefuse };
    case "NON_EXTRAIT":
      return { etat: "info", libelle: LIBELLES_PIECES.nonExtrait };
    default:
      return { etat: "info", libelle: p.statutExtraction };
  }
}

/** Faut-il continuer à interroger le serveur pour cette pièce ? */
export function extractionEnCours(p: Pick<PieceJointeApi, "statutExtraction">): boolean {
  return p.statutExtraction === "EN_ATTENTE" || p.statutExtraction === "EN_COURS";
}

function extensionDe(nom: string): string {
  const i = nom.lastIndexOf(".");
  return i < 0 ? "" : nom.slice(i).toLowerCase();
}

export interface ControleFichiers {
  acceptes: File[];
  messages: string[];
}

/** Pré-contrôle (confort) : extension, taille, nombre. Le serveur vérifie le contenu réel. */
export function controlerFichiers(fichiers: readonly File[], dejaJoints: number, limites: LimitesPiecesJointes): ControleFichiers {
  const acceptes: File[] = [];
  const messages: string[] = [];
  const maxMo = Math.floor(limites.tailleMaxOctets / (1024 * 1024));
  for (const f of fichiers) {
    if (!(EXTENSIONS_ACCEPTEES as readonly string[]).includes(extensionDe(f.name))) {
      messages.push(LIBELLES_PIECES.formatInconnu(f.name));
    } else if (f.size > limites.tailleMaxOctets) {
      messages.push(LIBELLES_PIECES.tropGros(f.name, maxMo));
    } else if (dejaJoints + acceptes.length >= limites.fichiersMax) {
      if (!messages.includes(LIBELLES_PIECES.tropDeFichiers(limites.fichiersMax))) messages.push(LIBELLES_PIECES.tropDeFichiers(limites.fichiersMax));
    } else {
      acceptes.push(f);
    }
  }
  return { acceptes, messages };
}

/** Chemin d'écran d'un document créé ou modifié, repéré dans le résumé de l'outil (« Écran : /seo/<site>/redaction/<doc> »). */
const MOTIF_ECRAN = /Écran\s*:\s*(\/seo\/[A-Za-z0-9_-]+\/redaction\/[A-Za-z0-9_-]+)/;

const OUTILS_DOCUMENT = new Set(["creer_document", "modifier_document"]);

export function cheminDocumentDepuisAppel(appel: { nom: string; statut: string; resume: string }): string | null {
  if (!OUTILS_DOCUMENT.has(appel.nom) || appel.statut !== "REUSSI") return null;
  return MOTIF_ECRAN.exec(appel.resume)?.[1] ?? null;
}

/** Fichiers déposés (glisser-déposer) : ignore les dossiers et les éléments qui ne sont pas des fichiers. */
export function fichiersDepuisTransfert(transfert: Pick<DataTransfer, "files"> | null): File[] {
  return transfert ? Array.from(transfert.files ?? []) : [];
}

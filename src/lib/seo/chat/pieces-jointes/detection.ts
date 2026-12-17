/**
 * Détection du type RÉEL d'un fichier d'après son contenu (octets), puis accord avec l'extension. Fichier pur : aucune entrée-sortie.
 *
 * Liste blanche : PDF, DOCX, TXT, MD, CSV, XLSX, PNG, JPEG. Le type annoncé par le navigateur n'est JAMAIS utilisé : le type
 * enregistré est le type canonique du contenu. Refus nets, avec un message clair, de :
 * - tout autre format (exécutable, archive, HTML, SVG, GIF, WebP, ancien .doc/.xls…) ;
 * - une extension qui ne correspond pas au contenu (un .exe renommé en .pdf) ;
 * - un PDF chiffré (/Encrypt), un document Office protégé par mot de passe (conteneur OLE) ou un ZIP aux entrées chiffrées ;
 * - un document Office avec macros (vbaProject.bin) et une archive Office « bombe » (trop d'entrées, taille décompressée excessive).
 */

export type TypeFichier = "pdf" | "docx" | "xlsx" | "txt" | "md" | "csv" | "png" | "jpeg";

export const MIME_CANONIQUE: Readonly<Record<TypeFichier, string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  png: "image/png",
  jpeg: "image/jpeg",
};

const EXTENSIONS: Readonly<Record<TypeFichier, readonly string[]>> = {
  pdf: ["pdf"],
  docx: ["docx"],
  xlsx: ["xlsx"],
  txt: ["txt", "text"],
  md: ["md", "markdown"],
  csv: ["csv"],
  png: ["png"],
  jpeg: ["jpg", "jpeg"],
};

export type CodeRefusFichier =
  | "FICHIER_VIDE"
  | "FORMAT_NON_AUTORISE"
  | "EXTENSION_INCOHERENTE"
  | "FICHIER_CHIFFRE"
  | "MACROS_REFUSEES"
  | "ARCHIVE_SUSPECTE"
  | "TROP_GROS"
  | "TROP_DE_FICHIERS"
  | "QUOTA_ATTEINT"
  | "ANTIVIRUS"
  | "ANTIVIRUS_INDISPONIBLE";

export type ResultatDetection = { ok: true; type: TypeFichier; mime: string } | { ok: false; code: CodeRefusFichier; message: string };

const refus = (code: CodeRefusFichier, message: string): ResultatDetection => ({ ok: false, code, message });

export const LISTE_FORMATS = "PDF, DOCX, TXT, MD, CSV, XLSX, PNG ou JPG";

const ENTREES_ZIP_MAX = 2_000;
const DECOMPRESSE_MAX = 200 * 1024 * 1024;

const commence = (b: Uint8Array, signature: readonly number[], decalage = 0) => signature.every((o, i) => b[decalage + i] === o);

/** Résumé du répertoire central d'un ZIP, sans rien décompresser. */
export interface ResumeZip {
  noms: string[];
  tailleDecompressee: number;
  chiffre: boolean;
}

/** Lit le répertoire central (fin d'archive) d'un ZIP ; `null` si l'archive est illisible ou tronquée. */
export function lireRepertoireZip(b: Buffer): ResumeZip | null {
  const min = Math.max(0, b.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = b.length - 22; i >= min; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const total = b.readUInt16LE(eocd + 10);
  let pos = b.readUInt32LE(eocd + 16);
  if (total > ENTREES_ZIP_MAX) return { noms: [], tailleDecompressee: Number.POSITIVE_INFINITY, chiffre: false };
  const noms: string[] = [];
  let taille = 0;
  let chiffre = false;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > b.length || b.readUInt32LE(pos) !== 0x02014b50) return null;
    const drapeaux = b.readUInt16LE(pos + 8);
    const tailleDec = b.readUInt32LE(pos + 24);
    const lNom = b.readUInt16LE(pos + 28);
    const lExtra = b.readUInt16LE(pos + 30);
    const lCom = b.readUInt16LE(pos + 32);
    if (pos + 46 + lNom > b.length) return null;
    if (drapeaux & 1) chiffre = true;
    taille += tailleDec;
    noms.push(b.toString("utf8", pos + 46, pos + 46 + lNom));
    pos += 46 + lNom + lExtra + lCom;
  }
  return { noms, tailleDecompressee: taille, chiffre };
}

function detecterZipOffice(b: Buffer): ResultatDetection {
  const zip = lireRepertoireZip(b);
  if (!zip) return refus("FORMAT_NON_AUTORISE", `Ce fichier n'est pas un document ${LISTE_FORMATS} lisible (archive endommagée).`);
  if (zip.chiffre) return refus("FICHIER_CHIFFRE", "Ce fichier est chiffré ou protégé par un mot de passe : retirez la protection puis rejoignez-le à nouveau.");
  if (zip.tailleDecompressee > DECOMPRESSE_MAX || zip.noms.length > ENTREES_ZIP_MAX) {
    return refus("ARCHIVE_SUSPECTE", "Ce document est refusé : sa taille une fois décompressé est anormale.");
  }
  const noms = zip.noms.map((n) => n.toLowerCase());
  if (noms.some((n) => n.endsWith("vbaproject.bin"))) return refus("MACROS_REFUSEES", "Les documents contenant des macros sont refusés.");
  if (!noms.includes("[content_types].xml")) return refus("FORMAT_NON_AUTORISE", `Format non autorisé. Formats acceptés : ${LISTE_FORMATS}.`);
  if (noms.includes("word/document.xml")) return { ok: true, type: "docx", mime: MIME_CANONIQUE.docx };
  if (noms.includes("xl/workbook.xml")) return { ok: true, type: "xlsx", mime: MIME_CANONIQUE.xlsx };
  return refus("FORMAT_NON_AUTORISE", `Format non autorisé. Formats acceptés : ${LISTE_FORMATS}.`);
}

/** Vrai si le contenu est du texte UTF-8 sans octet nul ni caractère de contrôle (hors tabulation, retours). */
export function estTexteUtf8(b: Buffer): boolean {
  const debut = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  const corps = b.subarray(debut);
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(corps);
  } catch {
    return false;
  }
  for (const o of corps) {
    if (o === 0) return false;
    if (o < 0x20 && o !== 0x09 && o !== 0x0a && o !== 0x0d && o !== 0x0c) return false;
  }
  return true;
}

/** Extension en minuscules, sans point (« rapport.final.PDF » → « pdf »), ou chaîne vide. */
export function extensionDe(nom: string): string {
  const i = nom.lastIndexOf(".");
  return i < 0 || i === nom.length - 1 ? "" : nom.slice(i + 1).trim().toLowerCase();
}

/**
 * Type réel d'un fichier : signature d'abord, puis accord avec l'extension. `nom` ne sert qu'à l'extension.
 */
export function detecterFichier(contenu: Buffer, nom: string): ResultatDetection {
  if (contenu.length === 0) return refus("FICHIER_VIDE", "Ce fichier est vide.");
  const ext = extensionDe(nom);
  let type: TypeFichier;

  if (commence(contenu, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    if (contenu.includes("/Encrypt")) return refus("FICHIER_CHIFFRE", "Ce PDF est chiffré ou protégé par un mot de passe : retirez la protection puis joignez-le à nouveau.");
    type = "pdf";
  } else if (commence(contenu, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    type = "png";
  } else if (commence(contenu, [0xff, 0xd8, 0xff])) {
    type = "jpeg";
  } else if (commence(contenu, [0x50, 0x4b, 0x03, 0x04]) || commence(contenu, [0x50, 0x4b, 0x05, 0x06])) {
    const r = detecterZipOffice(contenu);
    if (!r.ok) return r;
    type = r.type;
  } else if (commence(contenu, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    // Conteneur OLE : ancien .doc/.xls, ou document Office moderne chiffré (le chiffrement l'enferme dans ce conteneur).
    return refus("FICHIER_CHIFFRE", "Ce fichier est un ancien format Office ou un document protégé par mot de passe : enregistrez-le en .docx/.xlsx sans protection.");
  } else if (estTexteUtf8(contenu)) {
    const candidats = (["md", "csv", "txt"] as const).filter((t) => EXTENSIONS[t].includes(ext));
    if (candidats.length === 0) {
      return refus("EXTENSION_INCOHERENTE", `Ce fichier texte doit se terminer par .txt, .md ou .csv (reçu : « ${ext || "sans extension"} »).`);
    }
    type = candidats[0];
  } else {
    return refus("FORMAT_NON_AUTORISE", `Format non autorisé. Formats acceptés : ${LISTE_FORMATS}.`);
  }

  if (!EXTENSIONS[type].includes(ext)) {
    return refus("EXTENSION_INCOHERENTE", `L'extension « ${ext || "absente"} » ne correspond pas au contenu du fichier (qui est de type ${type.toUpperCase()}).`);
  }
  return { ok: true, type, mime: MIME_CANONIQUE[type] };
}

/** Nom d'affichage nettoyé : sans chemin, sans caractère de contrôle ni de direction, 200 caractères au plus. */
export function nettoyerNom(brut: string): string {
  const base = brut.split(/[\\/]/).pop() ?? "";
  const propre = base
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const nom = propre === "" || propre === "." || propre === ".." ? "fichier" : propre;
  if (nom.length <= 200) return nom;
  const ext = extensionDe(nom);
  return ext ? `${nom.slice(0, 195 - ext.length)}….${ext}` : nom.slice(0, 199) + "…";
}

/**
 * Extraction du TEXTE d'un fichier joint, par format. Aucune exécution du contenu : pas de macros, pas de formules évaluées (la
 * valeur déjà calculée d'une cellule est lue telle quelle), pas de chargement d'adresse externe, jamais de binaire en sortie.
 *
 * Plafonds : texte total (`maxCaracteres`), pages d'un PDF (`maxPages`), feuilles, lignes et colonnes d'un tableur, durée
 * (`delaiMs`). Un dépassement TRONQUE (drapeau `tronque`) sans échouer ; seul le délai échoue.
 * Résultat : `{ ok: true, texte, tronque }` ou `{ ok: false, statut, message }` (statut REFUSE : fichier protégé ; ECHEC : illisible).
 * Le texte renvoyé est BRUT : masquage des secrets et des e-mails et nettoyage sont faits par `nettoyerTexteExtrait`.
 */
import type { TypeFichier } from "./detection";

export interface LimitesExtraction {
  maxCaracteres: number;
  maxPages: number;
  delaiMs: number;
}

export type ResultatExtraction =
  | { ok: true; texte: string; tronque: boolean; pages?: number }
  | { ok: false; statut: "REFUSE" | "ECHEC"; message: string };

const FEUILLES_MAX = 10;
const LIGNES_MAX = 2_000;
const COLONNES_MAX = 50;

const echec = (message: string): ResultatExtraction => ({ ok: false, statut: "ECHEC", message });

/** Coupe à `max` caractères (sans casser une paire de substitution). */
function borner(texte: string, max: number): { texte: string; tronque: boolean } {
  if (texte.length <= max) return { texte, tronque: false };
  let fin = max;
  const c = texte.charCodeAt(fin - 1);
  if (c >= 0xd800 && c <= 0xdbff) fin -= 1;
  return { texte: texte.slice(0, fin), tronque: true };
}

/** Course contre la montre : si le délai est dépassé, `surDelai` libère les ressources et la promesse échoue. */
async function avecDelai<T>(travail: Promise<T>, delaiMs: number, surDelai?: () => void): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      travail,
      new Promise<never>((_, rejeter) => {
        minuteur = setTimeout(() => {
          surDelai?.();
          rejeter(new Error("DELAI"));
        }, delaiMs);
      }),
    ]);
  } finally {
    if (minuteur) clearTimeout(minuteur);
  }
}

function messageDeDelai(e: unknown): string | null {
  return e instanceof Error && e.message === "DELAI" ? "L'analyse du fichier a pris trop de temps : il est trop complexe." : null;
}

export function extraireTexteBrut(contenu: Buffer, type: Exclude<TypeFichier, "png" | "jpeg" | "pdf" | "docx" | "xlsx">, l: LimitesExtraction): ResultatExtraction {
  void type;
  const debut = contenu.length >= 3 && contenu[0] === 0xef && contenu[1] === 0xbb && contenu[2] === 0xbf ? 3 : 0;
  const { texte, tronque } = borner(contenu.toString("utf8", debut), l.maxCaracteres);
  return { ok: true, texte, tronque };
}

export async function extrairePdf(contenu: Buffer, l: LimitesExtraction): Promise<ResultatExtraction> {
  const { PDFParse, PasswordException } = await import("pdf-parse");
  const lecteur = new PDFParse({ data: new Uint8Array(contenu), isEvalSupported: false, verbosity: 0 });
  try {
    const r = await avecDelai(lecteur.getText({ first: l.maxPages }), l.delaiMs, () => void lecteur.destroy().catch(() => undefined));
    // Texte page par page (repère « [Page N] » utile pour citer), sans le marqueur de pied de page de la bibliothèque.
    const parPage = r.pages.filter((p) => p.text.trim() !== "").map((p) => `[Page ${p.num}]\n${p.text.trim()}`);
    const { texte, tronque } = borner(parPage.join("\n\n"), l.maxCaracteres);
    if (texte.trim() === "") return echec("Ce PDF ne contient aucun texte lisible (document scanné ou composé d'images).");
    return { ok: true, texte, tronque: tronque || r.total > l.maxPages, pages: r.total };
  } catch (e) {
    const delai = messageDeDelai(e);
    if (delai) return echec(delai);
    if (e instanceof PasswordException) return { ok: false, statut: "REFUSE", message: "Ce PDF est protégé par un mot de passe." };
    return echec("Ce PDF est endommagé ou illisible.");
  } finally {
    await lecteur.destroy().catch(() => undefined);
  }
}

export async function extraireDocx(contenu: Buffer, l: LimitesExtraction): Promise<ResultatExtraction> {
  try {
    const mammoth = (await import("mammoth")).default;
    const r = await avecDelai(mammoth.extractRawText({ buffer: contenu }), l.delaiMs);
    const { texte, tronque } = borner(r.value, l.maxCaracteres);
    if (texte.trim() === "") return echec("Ce document Word ne contient aucun texte.");
    return { ok: true, texte, tronque };
  } catch (e) {
    return echec(messageDeDelai(e) ?? "Ce document Word est endommagé ou illisible.");
  }
}

type ValeurCellule = unknown;

/** Texte d'une cellule : valeur DÉJÀ calculée (jamais de formule évaluée), sans retour à la ligne ni séparateur de colonne. */
export function texteDeCellule(valeur: ValeurCellule): string {
  if (valeur === null || valeur === undefined) return "";
  if (valeur instanceof Date) return Number.isNaN(valeur.getTime()) ? "" : valeur.toISOString().slice(0, 10);
  if (typeof valeur === "object") {
    const v = valeur as Record<string, unknown>;
    if (Array.isArray(v.richText)) return texteDeCellule(v.richText.map((x) => (x as { text?: string }).text ?? "").join(""));
    if ("result" in v) return texteDeCellule(v.result); // formule : le résultat enregistré
    if (typeof v.text === "string") return texteDeCellule(v.text); // lien : son texte, jamais l'adresse
    if (typeof v.error === "string") return v.error;
    return "";
  }
  return String(valeur).replace(/[\r\n\t|]+/g, " ").trim();
}

export async function extraireXlsx(contenu: Buffer, l: LimitesExtraction): Promise<ResultatExtraction> {
  try {
    const ExcelJS = (await import("exceljs")).default;
    const classeur = new ExcelJS.Workbook();
    await avecDelai(classeur.xlsx.load(contenu as unknown as Parameters<typeof classeur.xlsx.load>[0]), l.delaiMs);
    const blocs: string[] = [];
    let tronque = classeur.worksheets.length > FEUILLES_MAX;
    for (const feuille of classeur.worksheets.slice(0, FEUILLES_MAX)) {
      const lignes: string[] = [`## Feuille : ${texteDeCellule(feuille.name)}`];
      const n = Math.min(feuille.rowCount, LIGNES_MAX);
      if (feuille.rowCount > LIGNES_MAX) tronque = true;
      for (let i = 1; i <= n; i++) {
        const ligne = feuille.getRow(i);
        const cellules: string[] = [];
        const colonnes = Math.min(ligne.cellCount, COLONNES_MAX);
        if (ligne.cellCount > COLONNES_MAX) tronque = true;
        for (let c = 1; c <= colonnes; c++) cellules.push(texteDeCellule(ligne.getCell(c).value));
        if (cellules.some((x) => x !== "")) lignes.push(cellules.join(" | ").replace(/(?:\s\|\s)+$/, ""));
      }
      blocs.push(lignes.join("\n"));
    }
    const borne = borner(blocs.join("\n\n"), l.maxCaracteres);
    if (!borne.texte.replace(/## Feuille : [^\n]*/g, "").trim()) return echec("Ce classeur ne contient aucune donnée.");
    return { ok: true, texte: borne.texte, tronque: tronque || borne.tronque };
  } catch (e) {
    return echec(messageDeDelai(e) ?? "Ce classeur est endommagé ou illisible.");
  }
}

/** Point d'entrée : l'extracteur du type, ou `null` pour un type sans extraction (images : OCR désactivé). */
export async function extraireSelonType(type: TypeFichier, contenu: Buffer, limites: LimitesExtraction): Promise<ResultatExtraction | null> {
  switch (type) {
    case "txt":
    case "md":
    case "csv":
      return extraireTexteBrut(contenu, type, limites);
    case "pdf":
      return extrairePdf(contenu, limites);
    case "docx":
      return extraireDocx(contenu, limites);
    case "xlsx":
      return extraireXlsx(contenu, limites);
    default:
      return null;
  }
}

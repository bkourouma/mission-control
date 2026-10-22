/**
 * Format commun des exports CSV de l'audit (pur, sans accès à la base).
 *
 * Format : BOM UTF-8 en tête (Excel lit les accents), séparateur « ; », fins de ligne CRLF, décimales à virgule,
 * champs entre guillemets si besoin (guillemets doublés). Protection contre l'injection de formule : une cellule texte
 * qui commence par = + - @ (ou tabulation, retour chariot) est préfixée d'une apostrophe. Ces règles viennent de
 * `csvCell` (data-table-logic.ts, pur), réutilisé tel quel pour que l'export serveur et l'export du tableau coïncident.
 */
import { csvCell, CSV_BOM, type CellValue } from "@/components/seo/ui/data-table-logic";

export type { CellValue };

const EOL = "\r\n";
const SEPARATOR = ";";

/** CSV complet : BOM, ligne d'en-tête puis les lignes ; toujours terminé par une fin de ligne. */
export function buildCsv(headers: readonly string[], rows: readonly (readonly (CellValue | undefined)[])[]): string {
  const lines = [headers, ...rows].map((line) => line.map((cell) => csvCell(cell)).join(SEPARATOR));
  return CSV_BOM + lines.join(EOL) + EOL;
}

export type ExportKind = "problemes" | "pages-controle" | "pages";

/**
 * Nom de fichier sûr : « audit-<domaine>-<type>-AAAA-MM-JJ.csv », uniquement [a-z0-9-] (aucun guillemet, aucun retour
 * à la ligne : pas d'injection d'en-tête). Domaine vide ou sans caractère exploitable : « site ».
 */
export function exportFilename(domain: string, kind: ExportKind, now: Date = new Date()): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "site";
  return `audit-${slug}-${kind}-${now.toISOString().slice(0, 10)}.csv`;
}

/** Encodage RFC 5987 (`filename*`) : tout caractère hors [A-Za-z0-9!#$&+.^_`|~-] est encodé en pourcentage (UTF-8). */
export function encodeRfc5987(value: string): string {
  return Array.from(new TextEncoder().encode(value), (b) => {
    const ch = String.fromCharCode(b);
    return b < 0x80 && /[A-Za-z0-9!#$&+.^_`|~-]/.test(ch) ? ch : `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

/** Valeur de `Content-Disposition` : `filename` ASCII sûr (repli) + `filename*` UTF-8 (nom réel, RFC 5987/6266). */
export function contentDisposition(filename: string): string {
  const ascii = filename.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9.-]/g, "-");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(filename)}`;
}

/** Réponse CSV : type, pièce jointe, jamais de cache ; `X-Export-Truncated: 1` si le plafond de lignes a été atteint. */
export function csvResponse(csv: string, filename: string, truncated = false): Response {
  const headers: Record<string, string> = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": contentDisposition(filename),
    "Cache-Control": "no-store",
  };
  if (truncated) headers["X-Export-Truncated"] = "1";
  return new Response(csv, { status: 200, headers });
}

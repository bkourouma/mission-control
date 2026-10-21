import { HttpError } from "@/lib/http";

/**
 * Lecture des fichiers d'import de mots-clés (CSV ou TXT). PUR : aucun accès base, utilisable côté navigateur comme serveur.
 * Le CSV accepte les séparateurs « , » « ; » et tabulation, les guillemets, le BOM et les fins de ligne Windows.
 */

/** Taille maximale d'un import (octets) et nombre maximal de lignes de données. */
export const IMPORT_MAX_BYTES = 1_048_576;
export const IMPORT_MAX_LINES = 5000;

export interface ImportItem {
  query: string;
  tags?: string[];
  page?: string;
}

export interface ImportIgnored {
  /** Numéro de ligne (à partir de 1) dans le fichier. */
  line: number;
  reason: string;
}

export interface ParsedImport {
  items: ImportItem[];
  ignored: ImportIgnored[];
}

const QUERY_HEADERS = new Set(["mot-cle", "mots-cles", "mot cle", "mots cles", "motcle", "keyword", "keywords", "query", "queries", "requete", "requetes"]);
const TAGS_HEADERS = new Set(["etiquette", "etiquettes", "tag", "tags", "groupe", "groupes", "group", "groups"]);
const PAGE_HEADERS = new Set(["page", "pages", "url", "page cible", "url cible", "target", "target page", "target url"]);

/** « Mot-clé » → « mot-cle » : sans accents, minuscules, espaces simples. */
function headerKey(cell: string): string {
  return cell.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[_\s]+/g, " ").trim();
}

/** Retire BOM, caractères de contrôle et symboles initiaux de formule (= + - @) d'une cellule. */
export function cleanCell(raw: string): string {
  let text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  text = text.replace(/^[=+\-@\s\t]+/, "");
  return text.trim();
}

/** Séparateur le plus fréquent de la première ligne non vide (hors guillemets). */
function detectDelimiter(content: string): string {
  const firstLine = content.split("\n").find((l) => l.trim() !== "") ?? "";
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  let best = ",";
  for (const d of [",", ";", "\t"]) if (counts[d] > counts[best]) best = d;
  return best;
}

interface Row {
  line: number;
  cells: string[];
}

/** Découpe le contenu en lignes de cellules (guillemets doublés, retours à la ligne dans les guillemets). */
function parseRows(content: string, delimiter: string): Row[] {
  const rows: Row[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  const push = () => {
    cells.push(cell);
    cell = "";
  };
  const endRow = () => {
    push();
    if (cells.some((c) => c.trim() !== "")) rows.push({ line: rowLine, cells });
    cells = [];
  };
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      push();
    } else if (ch === "\n") {
      endRow();
      line++;
      rowLine = line;
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  endRow();
  return rows;
}

function splitTags(cell: string): string[] {
  return cell.split(/[|,;]/).map((t) => cleanCell(t)).filter(Boolean);
}

/**
 * Lit un fichier de mots-clés. `.txt` : un mot-clé par ligne ; sinon CSV (avec ou sans en-tête ; sans en-tête, la première
 * colonne est le mot-clé). Dépassement de taille ou de lignes : HttpError 400.
 */
export function parseKeywordImport(content: string, filename?: string): ParsedImport {
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > IMPORT_MAX_BYTES) throw new HttpError(400, "Le fichier dépasse 1 Mo : découpez-le en plusieurs imports.");
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const isTxt = /\.txt$/i.test(filename?.trim() ?? "");

  const items: ImportItem[] = [];
  const ignored: ImportIgnored[] = [];

  if (isTxt) {
    const lines = text.split("\n");
    let count = 0;
    lines.forEach((raw, index) => {
      if (raw.trim() === "") return;
      count++;
      if (count > IMPORT_MAX_LINES) throw new HttpError(400, `Le fichier dépasse ${IMPORT_MAX_LINES} lignes : découpez-le en plusieurs imports.`);
      const query = cleanCell(raw);
      if (!query) ignored.push({ line: index + 1, reason: "Ligne sans mot-clé exploitable." });
      else items.push({ query });
    });
    return { items, ignored };
  }

  const rows = parseRows(text, detectDelimiter(text));
  let queryCol = 0;
  let tagsCol = -1;
  let pageCol = -1;
  let start = 0;
  if (rows.length > 0) {
    const keys = rows[0].cells.map(headerKey);
    const q = keys.findIndex((k) => QUERY_HEADERS.has(k));
    if (q >= 0) {
      queryCol = q;
      tagsCol = keys.findIndex((k) => TAGS_HEADERS.has(k));
      pageCol = keys.findIndex((k) => PAGE_HEADERS.has(k));
      start = 1;
    }
  }
  if (rows.length - start > IMPORT_MAX_LINES) throw new HttpError(400, `Le fichier dépasse ${IMPORT_MAX_LINES} lignes : découpez-le en plusieurs imports.`);

  for (const row of rows.slice(start)) {
    const query = cleanCell(row.cells[queryCol] ?? "");
    if (!query) {
      ignored.push({ line: row.line, reason: "Ligne sans mot-clé exploitable." });
      continue;
    }
    const item: ImportItem = { query };
    if (tagsCol >= 0) {
      const tags = splitTags(row.cells[tagsCol] ?? "");
      if (tags.length) item.tags = tags;
    }
    if (pageCol >= 0) {
      // Une page commence par « / » ou « http » : on ne retire que les symboles de formule, pas la barre initiale.
      const page = (row.cells[pageCol] ?? "").replace(/\s+/g, " ").trim().replace(/^[=+\-@]+/, "").trim();
      if (page) item.page = page;
    }
    items.push(item);
  }
  return { items, ignored };
}

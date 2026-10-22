import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  EXPORT_MAX_ROWS,
  buildKeywordCsv,
  buildKeywordXlsx,
  csvResponse,
  exportFilename,
  ideaToExportRow,
  limitExportRows,
  listItemToExportRow,
  resolveExportColumns,
  sanitizeSheetName,
  xlsxResponse,
  type ExportRow,
} from "./export";
import { DEFAULT_EXPORT_COLUMNS, KEYWORD_EXPORT_COLUMNS, type KeywordIdea, type KeywordListItemDto } from "./types";

const PLACE = { locationCode: 2250, languageCode: "fr" };

const idea = (p: Partial<KeywordIdea> = {}): KeywordIdea => ({
  keyword: "chaussures de running",
  volume: 1200,
  difficulty: 42.5,
  difficultyLevel: "doable",
  intent: "commercial",
  cpc: 1.35,
  competition: 0.5,
  wordCount: 3,
  serpFeatures: ["images", "ai_overview"],
  ...p,
});

const item = (p: Partial<KeywordListItemDto> = {}): KeywordListItemDto => ({
  id: "i1",
  listId: "l1",
  keyword: "running",
  locationCode: 2250,
  locationLabel: "France",
  languageCode: "fr",
  data: null,
  dataAt: null,
  tags: [],
  note: null,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...p,
});

const cols = (ids: string[]) => resolveExportColumns(ids);

describe("lignes d'export", () => {
  it("idée : libellés français, lieu et langue de la recherche", () => {
    const row = ideaToExportRow(idea(), PLACE, { collectedAt: "2026-10-22T00:00:00.000Z" });
    expect(row).toMatchObject({
      keyword: "chaussures de running",
      volume: 1200,
      difficulty: 42.5,
      difficultyLevel: "Abordable",
      intent: "Commerciale",
      cpc: 1.35,
      serpFeatures: "Images, AI Overview",
      locationCode: 2250,
      languageCode: "fr",
      collectedAt: "2026-10-22T00:00:00.000Z",
      tags: null,
      note: null,
    });
  });
  it("idée : donnée inconnue = null, jamais 0", () => {
    const row = ideaToExportRow(idea({ volume: null, difficulty: null, difficultyLevel: null, intent: null, cpc: null, competition: null, serpFeatures: [] }), PLACE);
    expect(row).toMatchObject({ volume: null, difficulty: null, difficultyLevel: null, intent: null, cpc: null, competition: null, serpFeatures: null, collectedAt: null });
  });
  it("élément de liste : chiffres figés, étiquettes, note, date", () => {
    const row = listItemToExportRow(
      item({
        data: {
          query: "running",
          locationCode: 2250,
          languageCode: "fr",
          volume: 900,
          globalVolume: 5000,
          trend: [],
          difficulty: 10,
          difficultyLevel: "very_easy",
          intent: "informational",
          cpc: null,
          competition: 0,
          serpFeatures: ["video"],
          trafficPotential: 70,
          parentTopic: "sport",
          collectedAt: "2026-09-01T00:00:00.000Z",
        },
        dataAt: "2026-09-01T00:00:00.000Z",
        tags: ["marque", "été"],
        note: "à suivre",
      }),
    );
    expect(row).toMatchObject({
      keyword: "running",
      volume: 900,
      globalVolume: 5000,
      difficultyLevel: "Très facile",
      intent: "Informationnelle",
      cpc: null,
      competition: 0,
      serpFeatures: "Vidéos",
      trafficPotential: 70,
      parentTopic: "sport",
      tags: "marque, été",
      note: "à suivre",
      collectedAt: "2026-09-01T00:00:00.000Z",
      wordCount: 1,
    });
  });
  it("élément de liste sans chiffres : tout est vide", () => {
    const row = listItemToExportRow(item());
    expect(row.volume).toBeNull();
    expect(row.difficultyLevel).toBeNull();
    expect(row.collectedAt).toBeNull();
    expect(row.tags).toBeNull();
  });
});

describe("resolveExportColumns", () => {
  it("absent ou vide → colonnes par défaut", () => {
    expect(resolveExportColumns(undefined).map((c) => c.id)).toEqual([...DEFAULT_EXPORT_COLUMNS]);
    expect(resolveExportColumns([]).map((c) => c.id)).toEqual([...DEFAULT_EXPORT_COLUMNS]);
  });
  it("ordre canonique, sans doublon", () => {
    expect(resolveExportColumns(["cpc", "keyword", "cpc", "volume"]).map((c) => c.id)).toEqual(["keyword", "volume", "cpc"]);
  });
  it("id inconnu → erreur française 400, sans caractère de contrôle", () => {
    expect(() => resolveExportColumns(["keyword", "prix"])).toThrow(/Colonne d'export inconnue : « prix »/);
    try {
      resolveExportColumns(["a\r\nb"]);
    } catch (err) {
      expect((err as { status?: number }).status).toBe(400);
      expect((err as Error).message).not.toMatch(/[\r\n]/);
    }
    expect(() => resolveExportColumns(["__proto__"])).toThrow();
  });
});

describe("buildKeywordCsv", () => {
  const columns = cols(["keyword", "volume", "cpc", "note"]);
  const rows: ExportRow[] = [
    { ...listItemToExportRow(item({ keyword: "a;b", note: 'dit "oui"' })), volume: 1000, cpc: 1.5 },
    { ...listItemToExportRow(item({ keyword: "sans chiffres" })) },
  ];

  it("BOM, séparateur, CRLF, virgule décimale, guillemets doublés, en-têtes = libellés", () => {
    const csv = buildKeywordCsv(columns, rows);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Mot-clé;Volume mensuel;CPC (USD);Note");
    expect(lines[1]).toBe('"a;b";1000;1,5;"dit ""oui"""');
    expect(lines[2]).toBe("sans chiffres;;;");
    expect(lines[3]).toBe("");
    expect(csv).not.toMatch(/[^\r]\n/);
  });
  it("une donnée inconnue donne une cellule vide, pas 0", () => {
    const csv = buildKeywordCsv(cols(["keyword", "volume"]), [listItemToExportRow(item())]);
    expect(csv.split("\r\n")[1]).toBe("running;");
  });
  it("neutralise les formules dans les cellules texte", () => {
    const hostile = ["=cmd|' /C calc'!A0", "+1", "@x", "-1", "\t=1", " =1+1"];
    const csv = buildKeywordCsv(
      cols(["keyword"]),
      hostile.map((keyword) => ({ ...listItemToExportRow(item({ keyword })) })),
    );
    const lines = csv.slice(1).split("\r\n").slice(1, 1 + hostile.length);
    for (const line of lines) expect(line.replace(/^"/, "").startsWith("'")).toBe(true);
  });
});

describe("buildKeywordXlsx", () => {
  async function read(bytes: Uint8Array) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    return wb;
  }

  it("une feuille, en-têtes en gras figés, nombres numériques, vides vides", async () => {
    const columns = cols(["keyword", "volume", "cpc", "intent"]);
    const rows = [ideaToExportRow(idea(), PLACE), ideaToExportRow(idea({ keyword: "inconnu", volume: null, cpc: null, intent: null }), PLACE)];
    const wb = await read(await buildKeywordXlsx(columns, rows, "Idées : [test]"));
    expect(wb.worksheets).toHaveLength(1);
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe("Idées test");
    expect(ws.getRow(1).values).toEqual([undefined, "Mot-clé", "Volume mensuel", "Intention", "CPC (USD)"]);
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(ws.columnCount).toBe(4);
    expect(ws.getColumn(1).width).toBeGreaterThanOrEqual(14);
    expect(typeof ws.getCell(2, 2).value).toBe("number");
    expect(ws.getCell(2, 2).value).toBe(1200);
    expect(ws.getCell(2, 4).value).toBe(1.35);
    expect(typeof ws.getCell(2, 1).value).toBe("string");
    expect(ws.getCell(3, 2).value).toBeNull();
    expect(ws.getCell(3, 3).value).toBeNull();
    expect(ws.getCell(3, 4).value).toBeNull();
  });

  it("un texte « =1+1 » reste du texte, sans formule", async () => {
    const wb = await read(await buildKeywordXlsx(cols(["keyword", "note"]), [{ ...listItemToExportRow(item({ keyword: "=1+1", note: "+SUM(A1)" })) }], "x"));
    const cell = wb.worksheets[0]!.getCell(2, 1);
    expect(cell.value).toBe("=1+1");
    expect(typeof cell.value).toBe("string");
    expect(cell.formula).toBeUndefined();
    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(wb.worksheets[0]!.getCell(2, 2).value).toBe("+SUM(A1)");
  });

  it("toutes les colonnes d'export tiennent dans la feuille", async () => {
    const wb = await read(await buildKeywordXlsx(KEYWORD_EXPORT_COLUMNS, [listItemToExportRow(item())], "Liste"));
    expect(wb.worksheets[0]!.columnCount).toBe(KEYWORD_EXPORT_COLUMNS.length);
  });

  it("nom de feuille nettoyé", () => {
    expect(sanitizeSheetName("a[b]c:d*e?f/g\\h")).toBe("a b c d e f g h");
    expect(sanitizeSheetName("x".repeat(100))).toHaveLength(31);
    expect(sanitizeSheetName("[]")).toBe("Mots-clés");
    expect(sanitizeSheetName("'abc'")).toBe("abc");
    expect(sanitizeSheetName("a\nb")).toBe("a b");
  });
});

describe("exportFilename", () => {
  const now = new Date("2026-10-22T10:00:00.000Z");
  it("nom daté, nettoyé", () => {
    expect(exportFilename("idees", "Chaussures de Running", "csv", now)).toBe("mots-cles-idees-chaussures-de-running-2026-10-22.csv");
    expect(exportFilename("liste", "Été 2026 – Marque", "xlsx", now)).toBe("mots-cles-liste-ete-2026-marque-2026-10-22.xlsx");
  });
  it("nom hostile : retours à la ligne, guillemets, séparateurs", () => {
    const name = exportFilename("liste", 'a"\r\nSet-Cookie: x=1\n../../etc', "csv", now);
    expect(name).toMatch(/^[a-z0-9.-]+$/);
    expect(name).toBe("mots-cles-liste-a-set-cookie-x-1-etc-2026-10-22.csv".replace("etc", "etc"));
  });
  it("libellé vide ou très long", () => {
    expect(exportFilename("idees", "***", "csv", now)).toBe("mots-cles-idees-export-2026-10-22.csv");
    expect(exportFilename("idees", "a".repeat(500), "csv", now).length).toBeLessThan(110);
  });
});

describe("troncature et réponses", () => {
  it("coupe au plafond et le signale", () => {
    const rows = Array.from({ length: EXPORT_MAX_ROWS + 5 }, (_, i) => i);
    const out = limitExportRows(rows);
    expect(out.rows).toHaveLength(EXPORT_MAX_ROWS);
    expect(out.truncated).toBe(true);
    expect(limitExportRows([1, 2, 3])).toEqual({ rows: [1, 2, 3], truncated: false });
    expect(limitExportRows([1, 2, 3], 3).truncated).toBe(false);
    expect(limitExportRows([1, 2, 3], 2)).toEqual({ rows: [1, 2], truncated: true });
  });
  it("réponse CSV : en-têtes", async () => {
    const res = csvResponse("﻿a;b\r\n", "mots-cles-idees-x-2026-10-22.csv", true);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toContain('attachment; filename="mots-cles-idees-x-2026-10-22.csv"');
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Export-Truncated")).toBe("1");
    expect(await res.text()).toContain("a;b");
    expect(csvResponse("x", "f.csv").headers.get("X-Export-Truncated")).toBeNull();
  });
  it("réponse XLSX : type et octets intacts", async () => {
    const bytes = await buildKeywordXlsx(cols(["keyword"]), [listItemToExportRow(item())], "Liste");
    const res = xlsxResponse(bytes, "mots-cles-liste-x-2026-10-22.xlsx");
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const back = new Uint8Array(await res.arrayBuffer());
    expect(back.length).toBe(bytes.length);
    expect(back[0]).toBe(0x50);
    expect(back[1]).toBe(0x4b);
  });
});

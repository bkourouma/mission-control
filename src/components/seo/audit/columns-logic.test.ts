import { describe, expect, it } from "vitest";
import { AUDIT_PAGE_FIELDS } from "@/lib/seo/audit/types-filter";
import {
  DEFAULT_EXPLORER_COLUMNS,
  MAX_EXPLORER_COLUMNS,
  columnAlign,
  columnLabel,
  formatBytes,
  formatCell,
  formatNumber,
  moveColumn,
  normalizeColumns,
  toggleColumn,
} from "./columns-logic";
import { SAMPLE_PAGE, SAMPLE_PAGES } from "./fixtures-filter";

const norm = (s: string) => s.replace(/ /g, " ");

describe("normalizeColumns", () => {
  it("les colonnes par défaut sont toutes connues et incluent url", () => {
    expect(normalizeColumns(DEFAULT_EXPLORER_COLUMNS)).toEqual([...DEFAULT_EXPLORER_COLUMNS]);
    expect(DEFAULT_EXPLORER_COLUMNS[0]).toBe("url");
  });
  it("ignore les clés inconnues et dédoublonne", () => {
    expect(normalizeColumns(["url", "bidon", "title", "title", 12, null])).toEqual(["url", "title"]);
  });
  it("ajoute url en tête si absente ; entrée vide ou illisible : url seul", () => {
    expect(normalizeColumns("title,depth")).toEqual(["url", "title", "depth"]);
    expect(normalizeColumns("")).toEqual(["url"]);
    expect(normalizeColumns(undefined)).toEqual(["url"]);
    expect(normalizeColumns({ a: 1 })).toEqual(["url"]);
  });
  it("accepte un texte séparé par des virgules avec espaces", () => {
    expect(normalizeColumns(" url , title ,depth")).toEqual(["url", "title", "depth"]);
  });
  it("limite à 12 colonnes en gardant url", () => {
    const toutes = AUDIT_PAGE_FIELDS.map((f) => f.key).filter((k) => k !== "url");
    const cols = normalizeColumns(toutes);
    expect(cols).toHaveLength(MAX_EXPLORER_COLUMNS);
    expect(cols[0]).toBe("url");
  });
});

describe("toggleColumn / moveColumn", () => {
  it("ajoute puis retire une colonne", () => {
    const ajoutee = toggleColumn(["url", "title"], "depth");
    expect(ajoutee).toEqual(["url", "title", "depth"]);
    expect(toggleColumn(ajoutee, "depth")).toEqual(["url", "title"]);
  });
  it("ne retire jamais url", () => {
    expect(toggleColumn(["url", "title"], "url")).toEqual(["url", "title"]);
  });
  it("n'ajoute plus au-delà de 12 colonnes", () => {
    const douze = normalizeColumns(AUDIT_PAGE_FIELDS.map((f) => f.key));
    expect(toggleColumn(douze, "contentHash")).toEqual(douze);
  });
  it("ne crée pas de doublon et ignore une clé inconnue", () => {
    expect(toggleColumn(["url"], "inconnue" as never)).toEqual(["url"]);
  });
  it("déplace une colonne, sans effet aux extrémités", () => {
    expect(moveColumn(["url", "title", "depth"], "depth", -1)).toEqual(["url", "depth", "title"]);
    expect(moveColumn(["url", "title"], "url", -1)).toEqual(["url", "title"]);
    expect(moveColumn(["url", "title"], "title", 1)).toEqual(["url", "title"]);
  });
});

describe("formatCell", () => {
  it("null, vide et liste vide : tiret", () => {
    expect(formatCell("title", null)).toBe("—");
    expect(formatCell("title", undefined)).toBe("—");
    expect(formatCell("title", "")).toBe("—");
    expect(formatCell("schemaTypes", [])).toBe("—");
  });
  it("booléens : Oui / Non", () => {
    expect(formatCell("indexable", true)).toBe("Oui");
    expect(formatCell("indexable", false)).toBe("Non");
  });
  it("octets en o, Ko, Mo", () => {
    expect(norm(formatCell("htmlBytes", 512))).toBe("512 o");
    expect(norm(formatCell("htmlBytes", 48_213))).toBe("47,1 Ko");
    expect(norm(formatCell("imageBytes", 1_572_864))).toBe("1,5 Mo");
    expect(norm(formatBytes(1024))).toBe("1 Ko");
  });
  it("millisecondes et nombres avec séparateur de milliers", () => {
    expect(norm(formatCell("responseMs", 412))).toBe("412 ms");
    expect(norm(formatCell("responseMs", 1840.4))).toBe("1 840 ms");
    expect(norm(formatCell("wordCount", 12_800))).toBe("12 800");
    expect(formatCell("statusCode", 404)).toBe("404");
    expect(formatCell("linkRank", 4.25)).toBe("4,25");
    expect(formatNumber(-1234.5, 1)).toBe("-1 234,5");
  });
  it("listes : texte court, au plus trois éléments", () => {
    expect(formatCell("schemaTypes", ["Article", "BreadcrumbList"])).toBe("Article, BreadcrumbList");
    expect(formatCell("schemaTypes", ["a", "b", "c", "d", "e"])).toBe("a, b, c +2");
    expect(formatCell("hreflang", SAMPLE_PAGE.hreflang)).toBe("fr, en");
    expect(formatCell("redirectChain", [{ url: "https://x.test/a", status: 301 }])).toBe("1 redirection (301)");
  });
  it("texte long tronqué avec une ellipse, espaces normalisés", () => {
    const long = formatCell("title", "mot ".repeat(100));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("…")).toBe(true);
    expect(formatCell("title", "  deux   mots ")).toBe("deux mots");
  });
  it("formate chaque champ de chaque page d'exemple sans exception", () => {
    for (const p of SAMPLE_PAGES) {
      for (const f of AUDIT_PAGE_FIELDS) expect(typeof formatCell(f.key, p[f.key])).toBe("string");
    }
  });
});

describe("columnAlign / columnLabel", () => {
  it("nombres à droite, booléens au centre, texte à gauche", () => {
    expect(columnAlign("statusCode")).toBe("right");
    expect(columnAlign("indexable")).toBe("center");
    expect(columnAlign("url")).toBe("left");
    expect(columnAlign("schemaTypes")).toBe("left");
  });
  it("libellé français", () => {
    expect(columnLabel("statusCode")).toBe("Code HTTP");
  });
});

describe("colonnes d'images", () => {
  it("proposées dans le sélecteur avec leur libellé, hors colonnes par défaut", () => {
    expect(columnLabel("imagesLegacyFormat")).toBe("Images au format ancien");
    expect(columnLabel("imagesWithoutSize")).toBe("Images sans largeur ou sans hauteur");
    expect(DEFAULT_EXPLORER_COLUMNS).not.toContain("imagesLegacyFormat");
    expect(normalizeColumns(["url", "imagesLegacyFormat", "imagesWithoutSize"])).toEqual(["url", "imagesLegacyFormat", "imagesWithoutSize"]);
  });
  it("valeur nulle (audit ancien) : « — » ; nombre : aligné à droite", () => {
    expect(formatCell("imagesLegacyFormat", null)).toBe("—");
    expect(formatCell("imagesWithoutSize", 3)).toBe("3");
    expect(columnAlign("imagesWithoutSize")).toBe("right");
  });
});

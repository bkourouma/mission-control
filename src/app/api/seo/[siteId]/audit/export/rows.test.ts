import { describe, expect, it } from "vitest";
import type { IssuePageRow, IssueSummary } from "@/lib/seo/audit/score-issues";
import { buildCsv } from "./csv";
import {
  CHECK_PAGES_HEADERS,
  collectPaged,
  detailText,
  issuePagesToRows,
  pageHeaders,
  pagesToRows,
  pageValueToCell,
  PROBLEMS_HEADERS,
  problemsToRows,
  TRUNCATION_NOTICE,
  truncationRow,
} from "./rows";

const issue = (over: Partial<IssueSummary>): IssueSummary => ({
  checkId: "title-missing",
  label: "Titre manquant",
  report: "contenu",
  severity: "ERROR",
  scope: "page",
  count: 4,
  pageCount: 3,
  newCount: 1,
  impressions: 1200,
  clicks: 30,
  sampleIssueId: 7,
  isCustom: false,
  name: null,
  ...over,
});

describe("problemsToRows", () => {
  it("colonnes dans l'ordre demandé, libellés français", () => {
    expect(PROBLEMS_HEADERS).toEqual(["Contrôle", "Identifiant", "Rapport", "Niveau", "Portée", "Pages concernées", "Occurrences", "Nouveaux", "Impressions concernées", "Clics concernés"]);
    expect(problemsToRows([issue({})])).toEqual([["Titre manquant", "title-missing", "Contenu et balises", "Erreur", "Pages", 3, 4, 1, 1200, 30]]);
  });
  it("contrôle de site : « Site entier », pas de pages ; nouveaux nul = vide ; personnalisé sans rapport", () => {
    const rows = problemsToRows([
      issue({ checkId: "sitemap-missing", label: "Sitemap absent", scope: "site", pageCount: 0, count: 1, newCount: null, impressions: null, clicks: null, severity: "WARNING" }),
      issue({ checkId: "custom:abc", label: "Mon contrôle", report: null, isCustom: true, severity: "NOTICE" }),
    ]);
    expect(rows[0]).toEqual(["Sitemap absent", "sitemap-missing", expect.any(String), "Avertissement", "Site entier", null, 1, null, null, null]);
    expect(rows[1][2]).toBe("Personnalisé");
    expect(rows[1][3]).toBe("Remarque");
  });
  it("impact : cellules vides sans données Search Console, 0 conservé", () => {
    const rows = problemsToRows([issue({ impressions: null, clicks: null }), issue({ impressions: 0, clicks: 0 })]);
    expect(rows[0].slice(-2)).toEqual([null, null]);
    expect(rows[1].slice(-2)).toEqual([0, 0]);
    const csv = buildCsv(PROBLEMS_HEADERS, rows).split("\r\n");
    expect(csv[0].endsWith("Impressions concernées;Clics concernés")).toBe(true);
    expect(csv[1].endsWith(";4;1;;")).toBe(true);
  });
  it("colonne « Rapport » toujours renseignée ; un contrôle personnalisé affiche son nom", () => {
    const rows = problemsToRows([
      issue({ checkId: "custom:def", label: "Contrôle personnalisé", name: "Contenu court", report: "contenu", isCustom: true }),
      issue({ checkId: "custom:ghi", label: "Contrôle personnalisé", name: "Sans rapport", report: null, isCustom: true }),
    ]);
    expect(rows[0][0]).toBe("Contenu court");
    expect(rows[0][2]).toBe("Contenu et balises");
    expect(rows[1][2]).toBe("Personnalisé");
    expect(rows.every((r) => typeof r[2] === "string" && (r[2] as string).length > 0)).toBe(true);
  });
  it("CSV complet : injection de formule dans un nom de contrôle personnalisé neutralisée", () => {
    const csv = buildCsv(PROBLEMS_HEADERS, problemsToRows([issue({ label: "=HYPERLINK(\"http://x\")", isCustom: true })]));
    expect(csv.split("\r\n")[1].startsWith("\"'=HYPERLINK")).toBe(true);
  });
  it.each(["  =1+1", " +33", " -2", " @a", " \t=1", '  =HYPERLINK("http://x")'])("CSV : formule précédée d'espaces neutralisée dans un nom de contrôle : %j", (nom) => {
    const cell = buildCsv(PROBLEMS_HEADERS, problemsToRows([issue({ label: nom, isCustom: true })])).split("\r\n")[1];
    expect(cell.replace(/^"/, "").startsWith("'")).toBe(true);
  });
});

describe("issuePagesToRows", () => {
  const rows: IssuePageRow[] = [
    { pageId: 1, url: "https://exemple.com/a", statusCode: 200, title: "Titre; avec point-virgule", severity: "WARNING", detail: { longueur: 12, valeur: "court" }, issueId: 5, impressions: 10, clicks: 1 },
    { pageId: null, url: null, statusCode: null, title: null, severity: "ERROR", detail: null, issueId: 6, impressions: null, clicks: null },
  ];
  it("une ligne par page ; site entier sans URL", () => {
    expect(CHECK_PAGES_HEADERS).toEqual(["URL", "Code HTTP", "Titre", "Niveau", "Détail"]);
    const out = issuePagesToRows(rows);
    expect(out[0]).toEqual(["https://exemple.com/a", 200, "Titre; avec point-virgule", "Avertissement", "longueur : 12 ; valeur : court"]);
    expect(out[1]).toEqual(["Site entier", null, null, "Erreur", ""]);
  });
  it("détail coupé à 300 caractères", () => {
    const t = detailText({ x: "a".repeat(1000) });
    expect(t.length).toBe(300);
    expect(t.endsWith("…")).toBe(true);
    expect(detailText(null)).toBe("");
  });
});

describe("pages de l'explorateur", () => {
  it("en-têtes en libellés français", () => {
    expect(pageHeaders(["url", "statusCode", "responseMs"])).toEqual(["URL", "Code HTTP", "Temps de réponse (ms)"]);
  });
  it("valeurs lisibles : listes jointes par « | », booléens oui/non, nul vide", () => {
    expect(pageValueToCell(true)).toBe("oui");
    expect(pageValueToCell(false)).toBe("non");
    expect(pageValueToCell(null)).toBeNull();
    expect(pageValueToCell(undefined)).toBeNull();
    expect(pageValueToCell(Number.NaN)).toBeNull();
    expect(pageValueToCell(2.5)).toBe(2.5);
    expect(pageValueToCell(["Product", "Offer"])).toBe("Product | Offer");
    expect(pageValueToCell([])).toBe("");
    expect(pageValueToCell([{ url: "https://a.fr/", status: 301 }, { url: "https://a.fr/b", status: 200 }])).toBe("301 https://a.fr/ | 200 https://a.fr/b");
    expect(pageValueToCell([{ lang: "fr", url: "https://a.fr/" }])).toBe("fr : https://a.fr/");
  });
  it("colonnes Search Console ajoutées seulement si demandées, cellules vides si nulles", () => {
    expect(pageHeaders(["url"], true)).toEqual(["URL", "Impressions (28 j)", "Clics (28 j)"]);
    expect(pageHeaders(["url"])).toEqual(["URL"]);
    const rows = pagesToRows(["url"], [{ url: "https://a.fr/", gscImpressions: 12, gscClicks: 0 }, { url: "https://a.fr/b", gscImpressions: null, gscClicks: null }], true);
    expect(rows).toEqual([["https://a.fr/", 12, 0], ["https://a.fr/b", null, null]]);
    expect(pagesToRows(["url"], [{ url: "https://a.fr/", gscImpressions: 12 }])).toEqual([["https://a.fr/"]]);
  });
  it("les nouvelles colonnes d'images ont leur libellé français", () => {
    expect(pageHeaders(["imagesLegacyFormat", "imagesWithoutSize"])).toEqual(["Images au format ancien", "Images sans largeur ou sans hauteur"]);
  });
  it("lignes construites dans l'ordre des colonnes demandées", () => {
    const rows = pagesToRows(["url", "indexable", "linkRank", "schemaTypes"], [{ id: 1, url: "https://a.fr/", indexable: true, linkRank: 0.5, schemaTypes: ["Article"] }]);
    expect(rows).toEqual([["https://a.fr/", "oui", 0.5, "Article"]]);
    expect(buildCsv(pageHeaders(["url", "linkRank"]), [["https://a.fr/", 0.5]])).toBe("﻿URL;LinkRank interne\r\nhttps://a.fr/;0,5\r\n");
  });
});

describe("collectPaged", () => {
  const source = (n: number) => async (page: number, size: number) => ({
    total: n,
    rows: Array.from({ length: Math.max(0, Math.min(size, n - (page - 1) * size)) }, (_, i) => (page - 1) * size + i),
  });
  it("parcourt toutes les pages", async () => {
    const r = await collectPaged(source(450));
    expect(r.rows).toHaveLength(450);
    expect(r.rows[449]).toBe(449);
    expect(r.truncated).toBe(false);
  });
  it("résultat vide", async () => {
    expect(await collectPaged(source(0))).toEqual({ rows: [], truncated: false, total: 0 });
  });
  it("plafond : coupe et signale la troncature", async () => {
    let calls = 0;
    const r = await collectPaged(async (p, s) => {
      calls++;
      return source(1000)(p, s);
    }, { maxRows: 500 });
    expect(r.rows).toHaveLength(500);
    expect(r.truncated).toBe(true);
    expect(calls).toBe(3);
  });
  it("total exactement égal au plafond : pas de troncature", async () => {
    const r = await collectPaged(source(500), { maxRows: 500 });
    expect(r.rows).toHaveLength(500);
    expect(r.truncated).toBe(false);
  });
  it("plafond par défaut de 50 000 lignes, 200 par appel", async () => {
    let calls = 0;
    const r = await collectPaged(async (p, s) => {
      expect(s).toBe(200);
      calls++;
      return source(60_000)(p, s);
    });
    expect(r.rows).toHaveLength(50_000);
    expect(r.truncated).toBe(true);
    expect(calls).toBe(250);
  });
  it("s'arrête sur une page vide même si le total ment", async () => {
    const r = await collectPaged(async (p) => ({ total: 10_000, rows: p === 1 ? [1, 2, 3] : [] }));
    expect(r.rows).toEqual([1, 2, 3]);
  });
  it("mention de troncature", () => {
    expect(truncationRow()).toEqual([TRUNCATION_NOTICE]);
    expect(TRUNCATION_NOTICE).toContain("50 000");
  });
});

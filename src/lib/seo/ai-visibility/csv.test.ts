import { describe, expect, it } from "vitest";
import { buildVisibilityCsv, visibilityCsvFilename, type VisibilityCsvRow } from "./csv";

function row(p: Partial<VisibilityCsvRow> = {}): VisibilityCsvRow {
  return {
    runDate: "2026-10-24",
    prompt: "Quel CRM ?",
    model: "perplexity/sonar",
    state: "cited",
    kind: "both",
    sourceRank: 2,
    competitors: ["a.com", "b.com"],
    sources: ["https://exemple.com/x", "https://b.com"],
    excerpt: "Extrait",
    ...p,
  };
}

describe("buildVisibilityCsv", () => {
  it("produit BOM, en-têtes français, séparateur « ; » et CRLF", () => {
    const { csv, truncated } = buildVisibilityCsv({ siteDomain: "exemple.com", rows: [row()] });
    expect(truncated).toBe(false);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Date du relevé;Invite;Modèle;Site cité;Où;Rang de la source;Concurrents cités;Sources;Extrait");
    expect(lines[1]).toBe("2026-10-24;Quel CRM ?;perplexity/sonar;Oui;Sources et texte;2;a.com, b.com;https://exemple.com/x | https://b.com;Extrait");
    expect(lines[2]).toBe("");
  });
  it("libelle les états et laisse « Où » vide hors citation", () => {
    const { csv } = buildVisibilityCsv({
      siteDomain: "e.com",
      rows: [row({ state: "not_cited", kind: "none", sourceRank: null }), row({ state: "failed", kind: "source" }), row({ kind: "source" }), row({ kind: "text" })],
    });
    const l = csv.split("\r\n");
    expect(l[1]!.split(";").slice(3, 6)).toEqual(["Non", "", ""]);
    expect(l[2]!.split(";")[3]).toBe("Échec");
    expect(l[2]!.split(";")[4]).toBe("");
    expect(l[3]!.split(";")[4]).toBe("Sources");
    expect(l[4]!.split(";")[4]).toBe("Texte");
  });
  it("neutralise les formules et protège les séparateurs dans les données non fiables", () => {
    const { csv } = buildVisibilityCsv({
      siteDomain: "e.com",
      rows: [row({ excerpt: "=CMD()", prompt: '@SUM(1;2) "x"', competitors: ["+evil.com"], sources: ["-1+1"] })],
    });
    expect(csv).toContain(";'=CMD()");
    expect(csv).toContain("'@SUM(1;2)");
    expect(csv).toContain("'+evil.com");
    expect(csv).toContain("'-1+1");
    expect(csv).not.toMatch(/;=CMD/);
    const quoted = buildVisibilityCsv({ siteDomain: "e.com", rows: [row({ excerpt: "a;b\nc" })] }).csv;
    expect(quoted).toContain('"a;b\nc"');
  });
  it("limite les sources à 12", () => {
    const sources = Array.from({ length: 20 }, (_, i) => `https://s${i}.com`);
    const { csv } = buildVisibilityCsv({ siteDomain: "e.com", rows: [row({ sources })] });
    expect(csv).toContain("s11.com");
    expect(csv).not.toContain("s12.com");
  });
  it("plafonne à 5 000 lignes et le signale", () => {
    const rows = Array.from({ length: 5001 }, () => row());
    const { csv, truncated } = buildVisibilityCsv({ siteDomain: "e.com", rows });
    expect(truncated).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(5000 + 2);
    expect(buildVisibilityCsv({ siteDomain: "e.com", rows: rows.slice(0, 5000) }).truncated).toBe(false);
  });
  it("accepte une liste vide", () => {
    const { csv } = buildVisibilityCsv({ siteDomain: "e.com", rows: [] });
    expect(csv.split("\r\n")).toHaveLength(2);
  });
});

describe("visibilityCsvFilename", () => {
  it("construit un nom sûr", () => {
    expect(visibilityCsvFilename("exemple.com", "2026-10-24")).toBe("visibilite-ia-exemple-com-2026-10-24.csv");
    expect(visibilityCsvFilename("https://www.Exemple.com/page", new Date("2026-10-24T10:00:00Z"))).toBe("visibilite-ia-exemple-com-2026-10-24.csv");
  });
  it("neutralise les caractères dangereux et les dates invalides", () => {
    const n = visibilityCsvFilename("../../etc/pass wd\"<>.com", "pas une date");
    expect(n).toMatch(/^[a-z0-9.-]+$/);
    expect(n).not.toContain("..");
    expect(n.endsWith("-sans-date.csv")).toBe(true);
    expect(visibilityCsvFilename("", new Date("x"))).toBe("visibilite-ia-site-sans-date.csv");
    expect(visibilityCsvFilename("a".repeat(300) + ".com", "2026-10-24").length).toBeLessThan(100);
  });
});

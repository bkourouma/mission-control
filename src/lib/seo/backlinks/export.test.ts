import { describe, expect, it } from "vitest";
import { anchorsCsv, BACKLINKS_EXPORT_TYPES, backlinksExportFilename, comparisonCsv, diffCsv, domainsCsv, evolutionCsv, linksCsv } from "./export";
import type { BacklinkRow, ReferringDomainRow, SnapshotSummary } from "./types";

const BOM = "﻿";
const rows = (csv: string): string[] => csv.replace(BOM, "").split("\r\n");

const domain = (extra: Partial<ReferringDomainRow> = {}): ReferringDomainRow => ({
  domain: "a.com",
  rank: 555,
  backlinks: 12,
  firstSeen: "2026-03-04T00:00:00Z",
  country: "FR",
  ...extra,
});
const link = (extra: Partial<BacklinkRow> = {}): BacklinkRow => ({
  urlFrom: "https://a.com/p",
  urlTo: "https://moi.com/",
  domainFrom: "a.com",
  anchor: "mon ancre",
  dofollow: true,
  firstSeen: "2026-03-04",
  lastSeen: "2026-10-01",
  domainRank: 300,
  ...extra,
});

describe("domainsCsv", () => {
  it("BOM, en-têtes français, CRLF final, rang en autorité", () => {
    const csv = domainsCsv([domain()]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(rows(csv)).toEqual(["Domaine;Autorité (0-100);Liens;Première vue;Pays", "a.com;56;12;2026-03-04;FR", ""]);
  });
  it("donnée inconnue => cellule vide, jamais 0", () => {
    expect(rows(domainsCsv([domain({ rank: null, firstSeen: null, country: null })]))[1]).toBe("a.com;;12;;");
  });
  it("neutralise les formules", () => {
    expect(rows(domainsCsv([domain({ domain: '=HYPERLINK("http://x")' })]))[1]).toMatch(/^"'=HYPERLINK\(""http:\/\/x""\)";/);
  });
  it("liste vide : BOM et en-têtes seuls", () => {
    expect(rows(domainsCsv([]))).toEqual(["Domaine;Autorité (0-100);Liens;Première vue;Pays", ""]);
  });
});

describe("linksCsv", () => {
  it("lignes, dofollow oui/non, ancre vide", () => {
    const r = rows(linksCsv([link(), link({ anchor: null, dofollow: false, domainRank: null, lastSeen: null })]));
    expect(r[0]).toBe("Page source;Page cible;Domaine source;Ancre;Dofollow;Autorité du domaine (0-100);Première vue;Dernière vue");
    expect(r[1]).toBe("https://a.com/p;https://moi.com/;a.com;mon ancre;oui;30;2026-03-04;2026-10-01");
    expect(r[2]).toBe("https://a.com/p;https://moi.com/;a.com;;non;;2026-03-04;");
  });
  it("ancre avec point-virgule, guillemet, formule", () => {
    const r = linksCsv([link({ anchor: 'a;"b"' }), link({ anchor: "=1+1" }), link({ anchor: "@cmd" })]);
    expect(r).toContain('"a;""b"""');
    expect(r).toContain("'=1+1");
    expect(r).toContain("'@cmd");
  });
});

describe("anchorsCsv", () => {
  it("deux blocs séparés par une ligne vide, virgule décimale", () => {
    const csv = anchorsCsv(
      [{ anchor: "Exemple", category: "brand", backlinks: 60, referringDomains: null }],
      [
        { category: "brand", backlinks: 60, percent: 66.7 },
        { category: "other", backlinks: 30, percent: 33.3 },
      ],
    );
    expect(csv.startsWith(BOM)).toBe(true);
    expect(rows(csv)).toEqual([
      "Type d'ancre;Liens;Part (%)",
      "Marque;60;66,7",
      "Autre;30;33,3",
      "",
      "Ancre;Type d'ancre;Liens;Domaines référents",
      "Exemple;Marque;60;",
      "",
    ]);
  });
});

describe("diffCsv", () => {
  it("statut et type", () => {
    const csv = diffCsv({
      newLinks: [link()],
      lostLinks: [link({ urlFrom: "https://z.com/", domainFrom: "z.com", domainRank: null })],
      newDomains: [domain()],
      lostDomains: [domain({ domain: "old.com", rank: null, country: null })],
      approximate: true,
    });
    const r = rows(csv);
    expect(r[0]).toBe("Statut;Type;Domaine;Page source;Page cible;Ancre;Dofollow;Autorité (0-100);Liens;Pays;Première vue");
    expect(r[1]).toBe("Nouveau;Lien;a.com;https://a.com/p;https://moi.com/;mon ancre;oui;30;;;2026-03-04");
    expect(r[2]).toBe("Perdu;Lien;z.com;https://z.com/;https://moi.com/;mon ancre;oui;;;;2026-03-04");
    expect(r[3]).toBe("Nouveau;Domaine;a.com;;;;;56;12;FR;2026-03-04");
    expect(r[4]).toBe("Perdu;Domaine;old.com;;;;;;12;;2026-03-04");
  });
  it("vide", () => {
    expect(rows(diffCsv({ newLinks: [], lostLinks: [], newDomains: [], lostDomains: [], approximate: false }))).toHaveLength(2);
  });
});

describe("comparisonCsv", () => {
  it("lignes, écart négatif, concurrents manquants", () => {
    const r = rows(
      comparisonCsv({
        rows: [
          { domain: "moi.com", isOwn: true, authority: 40, rank: 400, backlinks: 100, referringDomains: 10, dofollowPercent: 75.5, collectedAt: "2026-10-01T10:00:00Z", gapToOwn: null },
          { domain: "b.com", isOwn: false, authority: 35, rank: 350, backlinks: null, referringDomains: null, dofollowPercent: null, collectedAt: null, gapToOwn: -5 },
        ],
        missing: ["absent.com"],
      }),
    );
    expect(r[0]).toBe("Domaine;Votre site;Autorité (0-100);Écart avec votre site;Liens;Domaines référents;Part dofollow (%);Date du relevé");
    expect(r[1]).toBe("moi.com;oui;40;;100;10;75,5;2026-10-01");
    expect(r[2]).toBe("b.com;non;35;-5;;;;");
    expect(r[3]).toBe("absent.com;non;;;;;;");
  });
});

describe("evolutionCsv", () => {
  const s = (over: Partial<SnapshotSummary> = {}): SnapshotSummary => ({
    id: "1",
    date: "2026-10-01T08:00:00.000Z",
    totalBacklinks: 120,
    referringDomains: 30,
    dofollow: 100,
    nofollow: 20,
    rank: 456,
    authority: 46,
    costUsd: 0.1,
    ...over,
  });
  it("une ligne par instantané", () => {
    const r = rows(evolutionCsv([s(), s({ date: "2026-10-20", totalBacklinks: null, dofollow: null, nofollow: null, rank: null, authority: null })]));
    expect(r[0]).toBe("Date du relevé;Autorité (0-100);Liens;Domaines référents;Liens dofollow;Liens nofollow;Part dofollow (%)");
    expect(r[1]).toBe("2026-10-01;46;120;30;100;20;83,3");
    expect(r[2]).toBe("2026-10-20;;;30;;;");
  });
});

describe("backlinksExportFilename", () => {
  const d = new Date("2026-10-24T12:00:00Z");
  it("nom standard", () => {
    expect(backlinksExportFilename("domaines", "exemple.com", d)).toBe("backlinks-domaines-exemple.com-2026-10-24.csv");
    expect(backlinksExportFilename("nouveaux-perdus", "Sous.Éxemple.com", d)).toBe("backlinks-nouveaux-perdus-sous.exemple.com-2026-10-24.csv");
  });
  it("caractères sûrs", () => {
    const name = backlinksExportFilename("liens", '../"évil"\r\n domaine/x', d);
    expect(name).toMatch(/^backlinks-liens-[a-z0-9.-]+-2026-10-24\.csv$/);
    expect(backlinksExportFilename("liens", "   ", d)).toBe("backlinks-liens-site-2026-10-24.csv");
  });
  it("liste des types", () => {
    expect(BACKLINKS_EXPORT_TYPES).toHaveLength(6);
  });
});

describe("colonne « Score de spam (0-100) »", () => {
  it("domaines : absente si aucun score, présente sinon, cellule vide pour un score inconnu", () => {
    expect(rows(domainsCsv([domain(), domain({ domain: "b.com" })]))[0]).not.toContain("spam");
    const csv = rows(domainsCsv([{ ...domain(), spamScore: 42 }, { ...domain({ domain: "b.com" }), spamScore: null }]));
    expect(csv[0]).toBe("Domaine;Autorité (0-100);Liens;Première vue;Pays;Score de spam (0-100)");
    expect(csv[1]).toMatch(/;42$/);
    expect(csv[2]).toMatch(/;$/);
  });
  it("liens : même règle", () => {
    expect(rows(linksCsv([link()]))[0]).not.toContain("spam");
    const csv = rows(linksCsv([{ ...link(), spamScore: 0 }, { ...link(), spamScore: null }]));
    expect(csv[0]).toMatch(/;Score de spam \(0-100\)$/);
    expect(csv[1]).toMatch(/;0$/);
    expect(csv[2]).toMatch(/;$/);
  });
});

import { describe, expect, it } from "vitest";
import { seoReportSchema, type SeoDossier } from "@/lib/seo";
import { cell, reportDay, SEO_REPORTS_README, seoReportFileName, seoReportMarkdown } from "@/lib/seo-markdown";

const report = seoReportSchema.parse({
  summary: "Le site baisse sur « audit seo » | la page manque de preuves.",
  pages: [
    {
      url: "https://exemple.com/audit",
      diagnosis: "## Titre parasite\nLa page ne cite pas le mot-clé dans le H1.",
      keywords: [{ query: "audit seo", trend: "down", position: 12.4, previousPosition: 8.1 }],
      recommendations: [
        { title: "Réécrire le H1", action: "rewrite", priority: "medium", details: "H1 proposé : « Audit SEO à Abidjan ».", keywords: ["audit seo"], effort: "small" },
        { title: "Ajouter une FAQ", action: "add", priority: "high", details: "5 questions.", keywords: [] },
      ],
    },
  ],
  site: { diagnosis: "Sitemap correct.", recommendations: [{ title: "Créer une page Tarifs", action: "new_page", priority: "low", details: "Adresse /tarifs.", keywords: ["prix audit"], page: null }] },
  competitors: [{ query: "audit seo", leaders: [{ url: "https://concurrent.ci/audit", title: "Audit SEO | Concurrent", strengths: "Une FAQ et des cas clients." }], takeaways: "Ajouter des preuves." }],
  competition: "concurrent.ci domine.",
  objectives: [{ query: "audit seo abidjan", diagnosis: "Absent du top 10." }],
  keywordTargets: [{ query: "agence seo abidjan", reason: "Intention d'achat.", page: null }],
});

const move = { query: "audit seo", page: "https://exemple.com/audit", clicks: 2, impressions: 120, ctr: 0.016, position: 12.4, prev: { clicks: 5, impressions: 100, position: 8.1 }, gain: -4.3 };
const dossier: SeoDossier = {
  site: { name: "Exemple", domain: "exemple.com", property: "sc-domain:exemple.com" },
  period: { start: "2026-09-13", end: "2026-10-10" },
  previousPeriod: { start: "2026-08-16", end: "2026-09-12" },
  totals: { clicks: 40, impressions: 2000, ctr: 0.02, position: 14.2 },
  previous: { clicks: 50, impressions: 1800, ctr: 0.0278, position: 12.9 },
  movers: { up: [], down: [move], nearFirstPage: [], new: [], lost: [] },
  keywords: [move],
  pages: [
    {
      url: "https://exemple.com/audit",
      reasons: ["en baisse"],
      totals: null,
      prev: null,
      keywords: [move],
      facts: { status: 200, finalUrl: "https://exemple.com/audit", title: "Audit | Exemple", metaDescription: "Un audit.", canonical: null, robots: null, lang: "fr", h1: ["Nos audits"], h2: [], h3: [], wordCount: 420, text: "…", internalLinks: 8, externalLinks: 1, images: 3, imagesWithoutAlt: 1, jsonLdTypes: ["Organization"] },
      fetchError: null,
    },
    { url: "https://exemple.com/vieux", reasons: [], totals: null, prev: null, keywords: [], facts: null, fetchError: "HTTP 404" },
  ],
  robots: { status: 200, text: "User-agent: *" },
  sitemap: { url: "https://exemple.com/sitemap.xml", count: 14, urls: [] },
  targets: {
    country: "Côte d'Ivoire",
    maxTracked: 10,
    tracked: [{ query: "audit seo abidjan", page: null, reason: null, googlePosition: null, history: [], searchConsole: { position: 23.5, impressions: 40, clicks: 0 } }],
    proposed: [],
    rejected: [],
    competitors: [
      { domain: "concurrent.ci", self: false, keywords: 1, top3: 1, avgPosition: 1, visibility: 100, change: 12.5, bestUrl: "https://concurrent.ci/audit" },
      { domain: "exemple.com", self: true, keywords: 0, top3: 0, avgPosition: null, visibility: 0, change: null, bestUrl: null },
    ],
    serp: [{ query: "audit seo abidjan", tracked: true, checkedAt: "2026-10-16T08:00:00.000Z", ownPosition: null, results: [{ position: 1, domain: "concurrent.ci", url: "https://concurrent.ci/audit", title: "Audit SEO | Concurrent" }] }],
    serpError: null,
  },
  generatedAt: "2026-10-17T07:00:00.000Z",
};

const run = { id: "cmrun123", siteDomain: "exemple.com", finishedAt: "2026-10-17T07:12:00.000Z", createdAt: "2026-10-17T07:00:00.000Z", model: "claude-sonnet-5-5", costUsd: 1.26, turns: 21 };

describe("rapport SEO en Markdown", () => {
  const md = seoReportMarkdown({ report, dossier, run, runUrl: "https://dash.example.com/runs/cmrun123" });

  it("est daté : en-tête lisible par un agent, nom de fichier et titre", () => {
    expect(reportDay(run)).toBe("2026-10-17");
    expect(seoReportFileName("2026-10-17")).toBe("2026-10-17-analyse-seo.md");
    expect(md.startsWith("---\ntype: rapport-seo\n")).toBe(true);
    const front = md.slice(0, md.indexOf("\n---\n", 4));
    expect(front).toContain('site: "exemple.com"');
    expect(front).toContain("date: 2026-10-17");
    expect(front).toContain('periode: "2026-09-13 → 2026-10-10"');
    expect(front).toContain("recommandations: 3");
    expect(front).toContain("priorite_haute: 1");
    expect(front).toContain('run: "https://dash.example.com/runs/cmrun123"');
    expect(md).toContain("# Rapport SEO · exemple.com · 17 octobre 2026");
  });

  it("garde le plan complet, dans l'ordre", () => {
    const sections = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(sections).toEqual([
      "Sommaire",
      "1. Synthèse",
      "2. Chiffres clés",
      "3. Plan d'action",
      "4. Analyse page par page",
      "5. Site entier",
      "6. Concurrence et objectifs",
      "7. Nouveaux mots-clés objectifs proposés",
      "8. Annexes : pages lues, robots.txt, sitemap, mots-clés",
      "9. Méthode et limites",
    ]);
  });

  it("numérote les recommandations (pages puis site) et les trie par priorité dans le plan d'action", () => {
    const plan = md.slice(md.indexOf("## 3. Plan d'action"), md.indexOf("## 4."));
    const order = [...plan.matchAll(/^\| (R\d+) \|/gm)].map((m) => m[1]);
    expect(order).toEqual(["R2", "R1", "R3"]); // haute, moyenne, basse
    expect(md).toContain("#### R1 · Réécrire le H1");
    expect(md).toContain("- **Type** : Priorité moyenne · Réécrire · effort petit");
    expect(md).toContain("#### R3 · Créer une page Tarifs");
    expect(md).toContain("- **Page** : nouvelle page ou site entier");
  });

  it("accorde l'unité des points : « pt » en dessous de 2, « pts » à partir de 2", () => {
    const md2 = seoReportMarkdown({ report, dossier: { ...dossier, targets: { ...dossier.targets!, competitors: [{ ...dossier.targets!.competitors[0], change: 1.2 }] } }, run, runUrl: "https://dash.example.com/runs/cmrun123" });
    expect(md2).toMatch(/\| concurrent\.ci \| 100 % \| \+1,2 pt \|/);
    expect(md).toMatch(/\| Taux de clic \| [^|]+\| [^|]+\| [^|]*pts? \|/);
  });

  it("reprend les chiffres Search Console, les mouvements, la concurrence et les annexes", () => {
    expect(md).toMatch(/\| Clics \| 40 \| 50 \| -20 % \|/);
    expect(md).toMatch(/\| Position moyenne \| 14,2 \| 12,9 \| -1,3 place\(s\) \|/);
    expect(md).toContain("#### En baisse (1)");
    expect(md).toMatch(/\| \*\*exemple\.com\*\* \(le site\) \| 0 % \|/);
    expect(md).toMatch(/\| concurrent\.ci \| 100 % \| \+12,5 pts \|/);
    expect(md).toContain("| audit seo abidjan | absent du top 10 | 23,5 | 40 | — |");
    expect(md).toContain("**audit seo abidjan** — Absent du top 10.");
    expect(md).toContain("| agence seo abidjan | Intention d'achat. | à créer |");
    expect(md).toContain("| https://exemple.com/vieux | HTTP 404 |");
    expect(md).toContain("- **Sitemap** : https://exemple.com/sitemap.xml — 14 adresse(s)");
    expect(md).toContain("coût 1,26 $");
    expect(md).toContain("### Mots-clés les plus affichés (1 sur 1)");
  });

  it("ne laisse ni une barre casser un tableau, ni un titre de Claude casser le plan", () => {
    expect(cell("a | b\nc")).toBe("a \\| b c");
    expect(cell("")).toBe("—");
    expect(md).not.toMatch(/^## Titre parasite/m);
    expect(md).toContain("Titre parasite\nLa page ne cite pas");
  });

  it("reste complet sans dossier (anciennes analyses) et avec un rapport vide", () => {
    const empty = seoReportMarkdown({ report: seoReportSchema.parse({ summary: "" }), dossier: null, run: { ...run, model: null, costUsd: null, turns: null } });
    expect(empty).toContain("_Données Search Console non conservées pour cette analyse._");
    expect(empty).toContain("_Aucune recommandation._");
    expect(empty).toContain("recommandations: 0");
    expect(empty).toContain("## 9. Méthode et limites");
  });

  it("le README du dossier donne la convention commune (nom, en-tête, plan)", () => {
    expect(SEO_REPORTS_README).toContain("AAAA-MM-JJ-<type>.md");
    expect(SEO_REPORTS_README).toContain("audit-chantier");
    expect(SEO_REPORTS_README).toContain("Ne jamais modifier un rapport existant");
  });
});

describe("rapport SEO sans Search Console", () => {
  it("le dit en tête et à la place des chiffres, sans période", () => {
    const md = seoReportMarkdown({ report, dossier: { ...dossier, searchConsole: { available: false, reason: "aucun mot-clé" }, movers: { up: [], down: [], nearFirstPage: [], new: [], lost: [] }, keywords: [] }, run });
    const front = md.slice(0, md.indexOf("\n---\n", 4));
    expect(front).toContain("search_console: false");
    expect(front).not.toContain("periode");
    expect(md).toContain("à partir de Google (sans données Search Console)");
    expect(md).toContain("**Search Console n'avait pas de données pour ce site** (aucun mot-clé)");
    expect(md).not.toContain("| Clics |");
  });
});

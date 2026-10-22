import { describe, expect, it } from "vitest";
import {
  AGENT_EXCERPT_MAX,
  buildAgentBlock,
  ga4EmptyHint,
  overviewLinks,
  showEmptyPeriodNotice,
  readReportSummary,
  summarizeReportText,
  visibilityView,
  type FinishedRunRow,
} from "@/lib/seo/dashboard-overview";

const run = (over: Partial<FinishedRunRow> & { id: string }): FinishedRunRow => ({
  createdAt: "2026-10-01T08:00:00.000Z",
  finishedAt: "2026-10-01T08:10:00.000Z",
  summary: null,
  report: null,
  ...over,
});

describe("summarizeReportText", () => {
  it("retire la mise en forme Markdown et replie les espaces", () => {
    const md = "## Synthèse\n\n- Le **trafic** progresse\n- Voir [la page](https://x.fr/a)\n\n`code` ok";
    expect(summarizeReportText(md)).toBe("Synthèse Le trafic progresse Voir la page code ok");
  });
  it("renvoie une chaîne vide sans contenu", () => {
    expect(summarizeReportText(null)).toBe("");
    expect(summarizeReportText("   \n ")).toBe("");
  });
  it("coupe à la fin d'une phrase quand c'est possible", () => {
    const text = `${"Premier point important sur le site. ".repeat(12)}Fin.`;
    const out = summarizeReportText(text, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.endsWith(".")).toBe(true);
  });
  it("coupe sur un mot avec une ellipse sinon", () => {
    const out = summarizeReportText("mot ".repeat(200), 50);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(51);
  });
  it("respecte la longueur par défaut", () => {
    expect(summarizeReportText("abc ".repeat(500)).length).toBeLessThanOrEqual(AGENT_EXCERPT_MAX + 1);
  });
});

describe("readReportSummary", () => {
  it("lit la synthèse et compte les recommandations", () => {
    const json = JSON.stringify({ summary: "Bonne dynamique.", site: { recommendations: [{}, {}] }, pages: [{ recommendations: [{}] }, { recommendations: [] }] });
    expect(readReportSummary(json)).toEqual({ summary: "Bonne dynamique.", recommendations: 3 });
  });
  it("tolère un JSON invalide, nul ou de forme inattendue", () => {
    expect(readReportSummary("pas du json")).toEqual({ summary: "", recommendations: 0 });
    expect(readReportSummary("null")).toEqual({ summary: "", recommendations: 0 });
    expect(readReportSummary(JSON.stringify({ summary: 4, site: null, pages: "x" }))).toEqual({ summary: "", recommendations: 0 });
    expect(readReportSummary(undefined)).toEqual({ summary: "", recommendations: 0 });
  });
});

describe("buildAgentBlock", () => {
  it("sans analyse : NONE, avec l'analyse en cours le cas échéant", () => {
    expect(buildAgentBlock([], null)).toEqual({ state: "NONE", running: null });
    const active = { id: "r9", status: "RUNNING" as const, createdAt: "2026-10-02T00:00:00.000Z" };
    expect(buildAgentBlock([], active)).toEqual({ state: "NONE", running: active });
  });
  it("choisit le rapport le plus récent et son extrait structuré", () => {
    const a = run({ id: "a", finishedAt: "2026-09-01T00:00:00.000Z", report: JSON.stringify({ summary: "Ancien." }) });
    const b = run({ id: "b", finishedAt: "2026-10-05T00:00:00.000Z", report: JSON.stringify({ summary: "Récent.", site: { recommendations: [{}] } }) });
    expect(buildAgentBlock([a, b], null)).toMatchObject({ state: "OK", runId: "b", excerpt: "Récent.", recommendations: 1, date: "2026-10-05T00:00:00.000Z" });
  });
  it("replie sur le dernier message quand le rapport est illisible", () => {
    const r = run({ id: "c", report: "{cassé", summary: "Résumé **libre**." });
    expect(buildAgentBlock([r], null)).toMatchObject({ state: "OK", runId: "c", excerpt: "Résumé libre.", recommendations: 0 });
  });
  it("saute une analyse sans synthèse pour la précédente exploitable", () => {
    const vide = run({ id: "v", finishedAt: "2026-10-09T00:00:00.000Z" });
    const bonne = run({ id: "g", finishedAt: "2026-10-03T00:00:00.000Z", summary: "Texte." });
    expect(buildAgentBlock([vide, bonne], null)).toMatchObject({ state: "OK", runId: "g" });
  });
  it("utilise la date de création sans date de fin", () => {
    const r = run({ id: "d", finishedAt: null, summary: "Texte." });
    expect(buildAgentBlock([r], null)).toMatchObject({ date: "2026-10-01T08:00:00.000Z" });
  });
  it("aucune synthèse exploitable : NONE", () => {
    expect(buildAgentBlock([run({ id: "x" })], null)).toEqual({ state: "NONE", running: null });
  });
});

describe("états des blocs", () => {
  it("visibilityView suit l'état du bloc", () => {
    expect(visibilityView({ state: "NO_KEYWORDS" })).toBe("choose-keywords");
    expect(visibilityView({ state: "NO_CHECK", tracked: 3 })).toBe("pending-check");
    expect(visibilityView({ state: "OK", tracked: 3, checked: 3, visibility: 12, change: null, top3: 1, top10: 2, averagePosition: 5, estimatedTraffic: 10, sparkline: [], device: "desktop", lastCheckAt: "2026-10-01T00:00:00.000Z" })).toBe("ready");
  });
  it("ga4EmptyHint distingue relier, attendre et échec", () => {
    expect(ga4EmptyHint("NOT_CONFIGURED").needsSettings).toBe(true);
    expect(ga4EmptyHint("NO_CREDENTIALS").needsSettings).toBe(true);
    expect(ga4EmptyHint("BACKFILLING")).toEqual({ hint: "Première collecte GA4 en cours", needsSettings: false });
    expect(ga4EmptyHint("FAILED").needsSettings).toBe(false);
    expect(ga4EmptyHint(null).hint).toMatch(/n'a pas pu/);
  });
});

describe("overviewLinks", () => {
  it("garde la période et pose l'onglet réel de Search Console", () => {
    const l = overviewLinks("s 1", "periode=7d&comparer=0");
    expect(l.pages).toBe("/seo/s%201/search-console?periode=7d&comparer=0&onglet=pages");
    expect(l.queries).toBe("/seo/s%201/search-console?periode=7d&comparer=0");
    expect(l.trafic).toBe("/seo/s%201/trafic?periode=7d&comparer=0");
    expect(l.positions).toBe("/seo/s%201/positions");
    expect(l.speed).toBe("/seo/s%201/audit/vitesse");
    expect(l.audit).toBe("/seo/s%201/audit");
  });
  it("sans période : pas de point d'interrogation superflu", () => {
    const l = overviewLinks("abc");
    expect(l.searchConsole).toBe("/seo/abc/search-console");
    expect(l.pages).toBe("/seo/abc/search-console?onglet=pages");
    expect(l.speed).toBe("/seo/abc/audit/vitesse");
  });
});

describe("showEmptyPeriodNotice", () => {
  it("affiche la notice d'une période vide quand la lecture a réussi", () => expect(showEmptyPeriodNotice("empty-period", false)).toBe(true));
  it("la masque après un échec de lecture (la bannière d'erreur suffit)", () => expect(showEmptyPeriodNotice("empty-period", true)).toBe(false));
  it("la masque pour les autres états", () => {
    expect(showEmptyPeriodNotice("ready", false)).toBe(false);
    expect(showEmptyPeriodNotice("no-data", false)).toBe(false);
  });
});

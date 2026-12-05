import { describe, expect, it } from "vitest";
import { shareOfVoice, summarize } from "@/lib/seo/ai-visibility/scores";
import { createDemoVisibilityApi, DEMO_SITE_DOMAIN, demoOverview, demoQuote, demoResultDetail } from "./demo";

describe("demoOverview", () => {
  const o = demoOverview();

  it("3 modèles, 8 invites dont 1 inactive, 2 relevés, historique de 5 points", () => {
    expect(o.models).toHaveLength(3);
    expect(o.prompts).toHaveLength(8);
    expect(o.prompts.filter((p) => !p.active)).toHaveLength(1);
    expect(o.run?.id).toBe("run-2");
    expect(o.previousRun?.id).toBe("run-1");
    expect(o.history).toHaveLength(5);
    expect(o.maxPrompts).toBe(50);
  });

  it("scores cohérents avec les résultats (calculés par les vraies fonctions)", () => {
    const cells = o.matrix.flatMap((r) => r.cells);
    const cited = cells.filter((c) => c.state === "cited").length;
    const answered = cells.filter((c) => c.state === "cited" || c.state === "not_cited").length;
    expect(o.overall.cited).toBe(cited);
    expect(o.overall.total).toBe(answered);
    expect(o.overall).toEqual(summarize([...Array(answered)].map((_, i) => ({ promptId: "p", model: "m", cited: i < cited, kind: "source" as const, sourceRank: 1, competitors: [] }))));
    expect(o.byModel.reduce((s, m) => s + m.total, 0)).toBe(o.overall.total);
    expect(o.history.at(-1)?.percent).toBe(o.overall.percent);
    expect(o.trend.delta).toBe((o.overall.percent ?? 0) - (o.history.at(-2)?.percent ?? 0));
    expect(o.trend.direction).toBe("up");
  });

  it("résultats variés : source, texte, deux, non cité, échec, invite en attente", () => {
    const cells = o.matrix.flatMap((r) => r.cells);
    expect(new Set(cells.filter((c) => c.state === "cited").map((c) => c.kind))).toEqual(new Set(["source", "text", "both"]));
    expect(cells.some((c) => c.state === "not_cited")).toBe(true);
    expect(cells.filter((c) => c.state === "failed")).toHaveLength(1);
    const pending = o.matrix.find((r) => r.cells.every((c) => c.state === "pending" && c.resultId === null));
    expect(pending?.active).toBe(true);
    expect(o.matrix.filter((r) => r.cells.every((c) => c.state === "pending"))).toHaveLength(2);
  });

  it("part de voix : le site et deux concurrents", () => {
    expect(o.shareOfVoice.map((r) => r.domain).sort()).toEqual([DEMO_SITE_DOMAIN, "concurrent-a.com", "concurrent-b.ci"].sort());
    expect(o.shareOfVoice.filter((r) => r.isSite)).toHaveLength(1);
    expect(shareOfVoice([], DEMO_SITE_DOMAIN, o.competitors)).toHaveLength(3);
  });

  it("chaque cellule renseignée mène à un détail cohérent", () => {
    for (const cell of o.matrix.flatMap((r) => r.cells)) {
      if (cell.state === "pending") continue;
      const d = demoResultDetail(cell.resultId as string);
      expect(d).not.toBeNull();
      expect(d?.result.model).toBe(cell.model);
      expect(d?.result.state).toBe(cell.state === "failed" ? "FAILED" : "OK");
      expect(d?.result.cited).toBe(cell.state === "cited");
      if (cell.state === "cited" && (cell.kind === "source" || cell.kind === "both")) {
        expect(d?.result.sources.find((s) => s.rank === cell.sourceRank)?.host.endsWith(DEMO_SITE_DOMAIN)).toBe(true);
      }
    }
    expect(demoResultDetail("inconnu")).toBeNull();
  });

  it("surcharges possibles (site archivé, IA non configurée)", () => {
    expect(demoOverview({ ai: { configured: false, message: "Clé absente." } }).ai.configured).toBe(false);
  });
});

describe("demoQuote", () => {
  it("7 invites actives × 3 modèles = 21 appels", () => {
    const q = demoQuote();
    expect(q.quote.calls).toBe(21);
    expect(q.block).toBeNull();
  });
  it("bloqué quand le plafond est trop bas ou l'IA absente", () => {
    expect(demoQuote(0.1).block?.code).toBe("cap_reached");
    expect(demoQuote(4, false).block?.code).toBe("not_configured");
  });
});

describe("createDemoVisibilityApi", () => {
  it("cancelRun : relevé arrêté et reprenable", async () => {
    const { run } = await createDemoVisibilityApi().cancelRun("run-3");
    expect(run).toMatchObject({ state: "STOPPED", resumable: true, cancellable: false });
  });
  it("ajoute, modifie et supprime des invites en mémoire", async () => {
    const api = createDemoVisibilityApi();
    const { prompt } = await api.addPrompt("Nouvelle question de test ?");
    expect((await api.overview()).prompts).toHaveLength(9);
    await api.updatePrompt(prompt.id, { active: false });
    expect((await api.overview()).prompts.find((p) => p.id === prompt.id)?.active).toBe(false);
    await api.deletePrompt(prompt.id);
    expect((await api.overview()).prompts).toHaveLength(8);
  });
});

describe("démonstration : rang, tonalité et sites cités", () => {
  const o = demoOverview();
  it("des rangs et des tonalités estimées cohérents avec le texte des réponses", () => {
    const cells = o.matrix.flatMap((r) => r.cells);
    const inText = cells.filter((c) => c.kind === "text" || c.kind === "both");
    expect(inText.length).toBeGreaterThan(0);
    for (const c of inText) {
      expect(c.brandRank).not.toBeNull();
      expect(["positive", "neutral", "negative"]).toContain(c.sentiment);
    }
    for (const c of cells.filter((x) => x.kind === "source" || x.kind === "none")) expect(c.brandRank).toBeNull();
    expect(new Set(inText.map((c) => c.sentiment)).size).toBeGreaterThan(1);
    expect(o.brandInsights).toHaveLength(o.models.length);
    expect(o.brandInsights.some((i) => i.averageRank !== null)).toBe(true);
  });
  it("sites cités : les sites cités partout en tête, votre site et un concurrent marqués", () => {
    expect(o.citedDomains.rows.slice(0, 2).map((r) => r.domain).sort()).toEqual(["blog.exemple-media.fr", "fr.wikipedia.org"]);
    expect(o.citedDomains.rows[0]!.sharePercent).toBe(100);
    expect(o.citedDomains.rows.some((r) => r.isSite)).toBe(true);
    expect(o.citedDomains.rows.some((r) => r.isCompetitor)).toBe(true);
    expect(o.citedDomains.totalAnswers).toBe(o.overall.total);
  });
  it("API de démonstration : propositions puis ajout groupé, profil conservé", async () => {
    const api = createDemoVisibilityApi();
    const s = await api.suggestPrompts();
    expect(s.suggestions.length).toBeGreaterThan(0);
    expect(s.maxPrompts).toBe(50);
    const res = await api.addPrompts(s.suggestions.slice(0, 2).map((x) => ({ text: x.text, origin: x.origin })));
    expect(res.added).toBe(2);
    expect(res.prompts).toHaveLength(10);
    const { prompt } = await api.addPrompt("Une nouvelle invite de test", "un acheteur");
    expect(prompt.persona).toBe("un acheteur");
  });
});

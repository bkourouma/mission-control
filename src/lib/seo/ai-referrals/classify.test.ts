import { describe, expect, it } from "vitest";
import { aggregateReferrers, AI_REFERRER_RULES, classifyReferrer, parseReferrer } from "./classify";
import { buildAiReferralsDto } from "./read";

describe("classifyReferrer", () => {
  it.each([
    ["chatgpt.com", "chatgpt"],
    ["chat.openai.com", "chatgpt"],
    ["openai.com", "chatgpt"],
    ["platform.openai.com", "chatgpt"],
    ["perplexity.ai", "perplexity"],
    ["www.perplexity.ai", "perplexity"],
    ["labs.perplexity.ai", "perplexity"],
    ["gemini.google.com", "gemini"],
    ["bard.google.com", "gemini"],
    ["copilot.microsoft.com", "copilot"],
    ["copilot.cloud.microsoft", "copilot"],
    ["https://www.bing.com/chat?q=x", "copilot"],
    ["claude.ai", "claude"],
    ["chat.mistral.ai", "other"],
    ["chat.deepseek.com", "other"],
    ["you.com", "other"],
    ["phind.com", "other"],
    ["meta.ai", "other"],
    ["grok.com", "other"],
    ["x.ai", "other"],
    ["poe.com", "other"],
    ["https://huggingface.co/chat/", "other"],
  ])("%s -> %s", (input, expected) => {
    expect(classifyReferrer(input)).toBe(expected);
  });

  it("tolère majuscules, www., port, point final, URL complète, espaces", () => {
    expect(classifyReferrer("  WWW.ChatGPT.com. ")).toBe("chatgpt");
    expect(classifyReferrer("chatgpt.com:443")).toBe("chatgpt");
    expect(classifyReferrer("https://chatgpt.com/c/abc?utm_source=x#h")).toBe("chatgpt");
    expect(classifyReferrer("https://user:pw@claude.ai:8443/chat")).toBe("claude");
    expect(classifyReferrer("HTTP://Perplexity.AI/search")).toBe("perplexity");
  });

  it("ne classe pas les faux positifs", () => {
    for (const bad of ["google.com", "www.google.com", "bing.com", "https://www.bing.com/search?q=chatgpt", "huggingface.co", "https://huggingface.co/models", "chatgpt.com.evil.com", "evilchatgpt.com", "notclaude.ai", "openai.com.evil.com", "claude.ai.evil.com", "bing.com.evil.com/chat", "evil.com/chatgpt.com", "facebook.com", "x.com", "", "   ", "pas un domaine", "http://", null, undefined, 42]) {
      expect(classifyReferrer(bad), String(bad)).toBeNull();
    }
  });

  it("la liste est unique : un domaine n'apparaît qu'une fois par chemin", () => {
    const keys = AI_REFERRER_RULES.map((r) => `${r.host}|${"pathPrefix" in r ? r.pathPrefix : ""}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("parseReferrer extrait hôte et chemin", () => {
    expect(parseReferrer("https://WWW.Bing.com:80/chat?x=1")).toEqual({ host: "bing.com", path: "/chat" });
    expect(parseReferrer("bing.com")).toEqual({ host: "bing.com", path: "" });
  });
});

describe("aggregateReferrers", () => {
  it("additionne par assistant, ignore le reste et les valeurs invalides", () => {
    const t = aggregateReferrers([
      { x: "chatgpt.com", y: 5 },
      { x: "chat.openai.com", y: 2 },
      { x: "perplexity.ai", y: 3 },
      { x: "google.com", y: 900 },
      { x: "", y: 50 },
      { x: null, y: 4 },
      { x: "claude.ai", y: -3 },
      { x: "gemini.google.com", y: Number.NaN },
      { x: "poe.com", y: 1 },
      { x: "you.com", y: 1 },
    ]);
    expect(t).toEqual({ chatgpt: 7, perplexity: 3, gemini: 0, copilot: 0, claude: 0, other: 2 });
  });
  it("liste vide", () => {
    expect(Object.values(aggregateReferrers([])).every((v) => v === 0)).toBe(true);
  });
});

describe("buildAiReferralsDto", () => {
  const rows = [
    { day: "2026-12-05", source: "chatgpt", visits: 6 },
    { day: "2026-12-04", source: "chatgpt", visits: 2 },
    { day: "2026-12-05", source: "claude", visits: 2 },
    { day: "2026-11-01", source: "claude", visits: 99 }, // hors fenêtre
    { day: "2026-12-05", source: "inconnue", visits: 99 },
  ];
  it("total, parts, jours à zéro, comparaison", () => {
    const d = buildAiReferralsDto({ days: 7, to: "2026-12-05", rows, previousRows: [{ day: "2026-11-28", source: "chatgpt", visits: 5 }], hasData: true });
    expect(d.from).toBe("2026-11-29");
    expect(d.total).toBe(10);
    expect(d.sources.map((s) => s.source)).toEqual(["chatgpt", "perplexity", "gemini", "copilot", "claude", "other"]);
    expect(d.sources[0]).toMatchObject({ visits: 8, sharePercent: 80 });
    expect(d.sources[4]).toMatchObject({ visits: 2, sharePercent: 20 });
    expect(d.daily).toHaveLength(7);
    expect(d.daily[6]).toEqual({ date: "2026-12-05", value: 8 });
    expect(d.daily[0].value).toBe(0);
    expect(d.series.map((s) => s.source)).toEqual(["chatgpt", "claude"]);
    expect(d.previousTotal).toBe(5);
    expect(d.changePercent).toBe(100);
  });
  it("tables vides : DTO vide, pas de comparaison", () => {
    const d = buildAiReferralsDto({ days: 28, to: "2026-12-05", rows: [], previousRows: [], hasData: false });
    expect(d).toMatchObject({ total: 0, previousTotal: null, changePercent: null, series: [], hasData: false });
    expect(d.daily).toHaveLength(28);
    expect(d.sources.every((s) => s.visits === 0 && s.sharePercent === 0)).toBe(true);
  });
});

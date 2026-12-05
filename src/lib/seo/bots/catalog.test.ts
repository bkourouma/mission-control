import { describe, expect, it } from "vitest";
import { AI_BOT_NAMES, BOT_CATALOG, BOT_NAMES, botFamily, classifyBot, type BotDefinition } from "./catalog";
import { comparablePath, normalizeBotPath, pathOfUrl } from "./path";

const REAL: Record<string, string[]> = {
  GPTBot: ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)", "GPTBot/1.2"],
  "OAI-SearchBot": ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot"],
  "ChatGPT-User": ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot"],
  ClaudeBot: ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"],
  "Claude-User": ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)"],
  PerplexityBot: ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)"],
  "Perplexity-User": ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)"],
  Bingbot: ["Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.1938.76 Mobile Safari/537.36 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"],
  Googlebot: [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Googlebot-Image/1.0",
  ],
  Applebot: ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)"],
  Amazonbot: ["Mozilla/5.0 AppleWebKit/600.2.5 (KHTML, like Gecko) Version/8.0.2 Safari/600.2.5 (Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)"],
  Bytespider: ["Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)"],
  CCBot: ["CCBot/2.0 (https://commoncrawl.org/faq/)"],
  "meta-externalagent": ["meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)"],
};

describe("catalogue des robots", () => {
  it("contient les 14 robots demandés, une seule fois", () => {
    expect([...BOT_NAMES].sort()).toEqual(Object.keys(REAL).sort());
    expect(new Set(BOT_NAMES).size).toBe(BOT_NAMES.length);
  });

  it("reconnaît chaque robot avec de vrais agents utilisateur", () => {
    for (const [name, agents] of Object.entries(REAL)) {
      for (const ua of agents) expect(classifyBot(ua)?.name, ua).toBe(name);
    }
  });

  it("reconnaît le robot quelle que soit la casse", () => {
    expect(classifyBot("mozilla (compatible; BINGBOT/2.0)")?.name).toBe("Bingbot");
    expect(classifyBot("gptbot/1.1")?.name).toBe("GPTBot");
  });

  it("aucun agent d'exemple n'est reconnu par deux entrées (pas de recouvrement)", () => {
    for (const ua of [...Object.values(REAL).flat(), ...BOT_CATALOG.map((b) => b.example)]) {
      const hits = (BOT_CATALOG as readonly BotDefinition[]).filter((b) => b.pattern.test(ua) && !(b.exclude && b.exclude.test(ua)));
      expect(hits.map((h) => h.name), ua).toHaveLength(1);
    }
  });

  it("chaque exemple du catalogue se classe sur son propre robot", () => {
    for (const b of BOT_CATALOG) expect(classifyBot(b.example)?.name).toBe(b.name);
  });

  it("ignore les agents inconnus et les cousins non suivis", () => {
    for (const ua of [
      "",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      "curl/8.5.0",
      "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
      "Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)",
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 (Linux; Android 6.0.1) AppleWebKit/537.36 (compatible; AdsBot-Google-Mobile; +http://www.google.com/mobile/adsbot.html)",
      "Mozilla/5.0 (compatible; Google-Extended)",
      "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)",
      "Mozilla/5.0 (compatible; GoogleOther)",
      "Mozilla/5.0 (compatible; Applebot-Extended/0.1)",
      "Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +searchbot@anthropic.com)",
      "meta-externalfetcher/1.1",
      "Mozilla/5.0 (compatible; BingPreview/1.0b)",
      "NotGPTBotAtAll",
    ]) {
      expect(classifyBot(ua), ua).toBeNull();
    }
  });

  it("Googlebot reste reconnu même si l'agent cite aussi un autre jeton Google sans exclusion", () => {
    expect(classifyBot("Mozilla/5.0 (compatible; Googlebot/2.1) Chrome/125 Safari")?.name).toBe("Googlebot");
  });

  it("une description contenant Googlebot et AdsBot n'est pas comptée comme Googlebot", () => {
    expect(classifyBot("Mozilla/5.0 (compatible; AdsBot-Google; imite Googlebot/2.1)")).toBeNull();
  });

  it("donne la famille de chaque robot", () => {
    expect(botFamily("GPTBot")).toBe("IA");
    expect(botFamily("ChatGPT-User")).toBe("IA");
    expect(botFamily("Googlebot")).toBe("moteur de recherche");
    expect(botFamily("Bingbot")).toBe("moteur de recherche");
    expect(botFamily("CCBot")).toBe("autre");
    expect(botFamily("Inconnu")).toBeNull();
    expect(AI_BOT_NAMES).toEqual(expect.arrayContaining(["GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot"]));
    expect(AI_BOT_NAMES).not.toContain("Googlebot");
  });

  it("chaque robot a un éditeur et un rôle en français", () => {
    for (const b of BOT_CATALOG) {
      expect(b.publisher.length).toBeGreaterThan(0);
      expect(b.role.length).toBeGreaterThan(10);
    }
  });
});

describe("normalizeBotPath", () => {
  it("retire paramètres et ancre", () => {
    expect(normalizeBotPath("/tarifs?utm_source=x#haut")).toBe("/tarifs");
    expect(normalizeBotPath("/a/b/?x=1")).toBe("/a/b/");
    expect(normalizeBotPath("https://exemple.com/p?q=1")).toBe("/p");
    expect(normalizeBotPath("https://exemple.com")).toBe("/");
    expect(normalizeBotPath("  /x  ")).toBe("/x");
  });
  it("refuse ce qui n'est pas un chemin", () => {
    for (const v of ["", "   ", "*", "tarifs", "/a\nb", "/a\u0000"]) expect(normalizeBotPath(v), JSON.stringify(v)).toBeNull();
  });
  it("borne la longueur à 300", () => {
    expect(normalizeBotPath("/" + "x".repeat(1000))).toHaveLength(300);
  });
  it("compare sans barre finale ni casse, et lit une adresse", () => {
    expect(comparablePath("/Tarifs/")).toBe("/tarifs");
    expect(comparablePath("/")).toBe("/");
    expect(pathOfUrl("https://www.exemple.com/tarifs?x=1")).toBe("/tarifs");
    expect(pathOfUrl("https://www.exemple.com")).toBe("/");
  });
});

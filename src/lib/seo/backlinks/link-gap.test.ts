import { describe, expect, it } from "vitest";
import type { LinkGapSourceItem } from "@/lib/dataforseo/backlinks-intersection-parse";
import {
  LINK_GAP_CACHE_KIND,
  LINK_GAP_LIMIT_PER_COMPETITOR,
  buildLinkGapData,
  buildLinkGapQuote,
  linkGapCacheTarget,
  linkGapCompetitors,
  linkGapCsv,
  linkGapExportFilename,
  linkGapPayload,
  linkGapStatus,
  mergeLinkGap,
  oldestCollectedAt,
  readLinkGapPayload,
  type CompetitorGapResult,
} from "./link-gap";

const item = (domain: string, extra: Partial<LinkGapSourceItem> = {}): LinkGapSourceItem => ({
  domain,
  rank: null,
  backlinks: null,
  referringPages: null,
  firstSeen: null,
  lostDate: null,
  spamScore: null,
  ...extra,
});

const result = (competitor: string, items: LinkGapSourceItem[], total = items.length, collectedAt = "2026-12-01T10:00:00.000Z"): CompetitorGapResult => ({
  competitor,
  data: { total, items },
  collectedAt,
});

describe("constantes et clé de cache", () => {
  it("clé <concurrent>|-<site>|<limite>, normalisée", () => {
    expect(LINK_GAP_CACHE_KIND).toBe("bl_link_gap");
    expect(LINK_GAP_LIMIT_PER_COMPETITOR).toBe(500);
    expect(linkGapCacheTarget("https://www.Rival.ci/", "Exemple.ci")).toBe("rival.ci|-exemple.ci|500");
    expect(linkGapCacheTarget("rival.ci", "exemple.ci", 20)).toBe("rival.ci|-exemple.ci|20");
  });
});

describe("linkGapCompetitors", () => {
  it("normalisés, sans doublon, sans le site ni ses sous-domaines, 10 au plus", () => {
    const raw = ["https://www.A.com", "a.com", "", "exemple.ci", "blog.exemple.ci", "b.com", ...Array.from({ length: 12 }, (_, i) => `c${i}.com`)];
    const out = linkGapCompetitors(raw, "www.exemple.ci");
    expect(out.slice(0, 3)).toEqual(["a.com", "b.com", "c0.com"]);
    expect(out).toHaveLength(10);
    expect(out).not.toContain("exemple.ci");
    expect(out).not.toContain("blog.exemple.ci");
  });
});

describe("mergeLinkGap", () => {
  it("fusionne par domaine source : concurrents liés dans l'ordre suivi, rang et spam max, liens additionnés, première vue la plus ancienne", () => {
    const rows = mergeLinkGap(
      [
        result("b.com", [item("src.fr", { rank: 300, backlinks: 2, spamScore: 10, firstSeen: "2025-01-01T00:00:00Z" })]),
        result("a.com", [item("WWW.Src.fr", { rank: 320, backlinks: null, spamScore: 30, firstSeen: "2024-06-01T00:00:00Z" })]),
      ],
      "exemple.ci",
      ["a.com", "b.com"],
    );
    expect(rows).toEqual([
      {
        domain: "src.fr",
        competitors: ["a.com", "b.com"],
        competitorCount: 2,
        rank: 320,
        authority: 32,
        spamScore: 30,
        backlinks: 2,
        firstSeen: "2024-06-01T00:00:00Z",
      },
    ]);
  });

  it("tri : nombre de concurrents desc, puis autorité desc (inconnue en dernier), puis domaine", () => {
    const rows = mergeLinkGap(
      [
        result("a.com", [item("z-solo.fr", { rank: 900 }), item("deux.fr", { rank: 100 }), item("inconnu.fr"), item("b-egal.fr", { rank: 500 }), item("a-egal.fr", { rank: 500 })]),
        result("b.com", [item("deux.fr", { rank: 100 })]),
      ],
      "exemple.ci",
    );
    expect(rows.map((r) => r.domain)).toEqual(["deux.fr", "z-solo.fr", "a-egal.fr", "b-egal.fr", "inconnu.fr"]);
    expect(rows.at(-1)).toMatchObject({ rank: null, authority: null, backlinks: null, spamScore: null });
  });

  it("le site, ses sous-domaines et les concurrents ne sont jamais proposés", () => {
    const rows = mergeLinkGap(
      [result("a.com", [item("exemple.ci"), item("blog.exemple.ci"), item("b.com"), item("shop.a.com"), item("ok.fr")]), result("b.com", [])],
      "exemple.ci",
    );
    expect(rows.map((r) => r.domain)).toEqual(["ok.fr"]);
  });

  it("aucune réponse : aucune ligne", () => {
    expect(mergeLinkGap([], "exemple.ci")).toEqual([]);
  });
});

describe("buildLinkGapData / oldestCollectedAt", () => {
  it("null sans donnée ; sinon état par concurrent (reçus, total, tronqué) et manquants", () => {
    expect(buildLinkGapData(["a.com"], new Map([["a.com", null]]), "exemple.ci")).toBeNull();
    const results = new Map<string, CompetitorGapResult | null>([
      ["a.com", result("a.com", [item("x.fr")], 1200, "2026-12-03T00:00:00.000Z")],
      ["b.com", null],
      ["c.com", result("c.com", [], 0, "2026-11-20T00:00:00.000Z")],
    ]);
    const data = buildLinkGapData(["a.com", "b.com", "c.com"], results, "exemple.ci")!;
    expect(data.missing).toEqual(["b.com"]);
    expect(data.rows.map((r) => r.domain)).toEqual(["x.fr"]);
    expect(data.competitors).toEqual([
      { domain: "a.com", collectedAt: "2026-12-03T00:00:00.000Z", received: 1, total: 1200, truncated: true },
      { domain: "b.com", collectedAt: null, received: null, total: null, truncated: false },
      { domain: "c.com", collectedAt: "2026-11-20T00:00:00.000Z", received: 0, total: 0, truncated: false },
    ]);
    expect(oldestCollectedAt(results.values())).toBe("2026-11-20T00:00:00.000Z");
    expect(oldestCollectedAt([null])).toBeNull();
  });
});

describe("charge utile du cache", () => {
  it("aller-retour, puis relecture protégée (forme fausse = null, éléments invalides ignorés)", () => {
    const data = { total: 3, items: [item("a.fr", { rank: 10, firstSeen: "2025-01-01T00:00:00Z" })] };
    expect(readLinkGapPayload(JSON.parse(JSON.stringify(linkGapPayload(data))))).toEqual(data);
    for (const bad of [null, "x", { v: 2, data }, { v: 1 }, { v: 1, data: { total: "3", items: [] } }, { v: 1, data: { total: 3 } }]) {
      expect(readLinkGapPayload(bad)).toBeNull();
    }
    const r = readLinkGapPayload({ v: 1, data: { total: 0, items: [{ domain: "WWW.B.fr", rank: "5" }, { domain: "" }, null, 4] } });
    expect(r).toEqual({ total: 1, items: [item("b.fr")] });
  });
});

describe("buildLinkGapQuote / linkGapStatus", () => {
  const cachedAt = { "a.com": new Date("2026-12-01T00:00:00Z"), "b.com": null };

  it("une ligne par concurrent ; le cache coûte 0 $ ; le plafond est vérifié", () => {
    const q = buildLinkGapQuote({ competitors: ["a.com", "b.com"], cachedAt, remainingUsd: 10 });
    expect(q.lines).toEqual([
      { id: "a.com", label: "Sites qui font un lien vers a.com", rows: 500, estimateUsd: 0.035, cached: true, cachedAt: "2026-12-01T00:00:00.000Z" },
      { id: "b.com", label: "Sites qui font un lien vers b.com", rows: 500, estimateUsd: 0.035, cached: false, cachedAt: null },
    ]);
    expect(q).toMatchObject({ payableUsd: 0.035, remainingUsd: 10, exceedsCap: false, allCached: false });
    expect(buildLinkGapQuote({ competitors: ["a.com", "b.com"], cachedAt, remainingUsd: 0.03 }).exceedsCap).toBe(true);
    const refresh = buildLinkGapQuote({ competitors: ["a.com", "b.com"], cachedAt, remainingUsd: 10, refresh: true });
    expect(refresh).toMatchObject({ payableUsd: 0.07, allCached: false });
    expect(buildLinkGapQuote({ competitors: [], cachedAt: {}, remainingUsd: 1 })).toMatchObject({ payableUsd: 0, allCached: true });
  });

  it("statut : sans concurrent, prêt, non configuré, plafond, à lancer", () => {
    const needs = buildLinkGapQuote({ competitors: ["b.com"], cachedAt, remainingUsd: 10 });
    const ready = buildLinkGapQuote({ competitors: ["a.com"], cachedAt, remainingUsd: 10 });
    const over = buildLinkGapQuote({ competitors: ["b.com"], cachedAt, remainingUsd: 0 });
    expect(linkGapStatus({ competitors: 0, quote: ready, configured: true })).toBe("no_competitors");
    expect(linkGapStatus({ competitors: 1, quote: ready, configured: false })).toBe("ready");
    expect(linkGapStatus({ competitors: 1, quote: needs, configured: false })).toBe("not_configured");
    expect(linkGapStatus({ competitors: 1, quote: over, configured: true })).toBe("cap_reached");
    expect(linkGapStatus({ competitors: 1, quote: needs, configured: true })).toBe("needs_call");
  });
});

describe("export CSV", () => {
  it("BOM, « ; », CRLF, inconnu = cellule vide, formules neutralisées", () => {
    const csv = linkGapCsv([
      { domain: "src.fr", competitors: ["a.com", "b.com"], competitorCount: 2, rank: 412, authority: 41, spamScore: 7, backlinks: 3, firstSeen: "2024-06-01T00:00:00Z" },
      { domain: "=cmd.fr", competitors: ["a.com"], competitorCount: 1, rank: null, authority: null, spamScore: null, backlinks: null, firstSeen: null },
    ]);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe(
      "Domaine source;Concurrents liés;Nombre de concurrents liés;Autorité du domaine (0-100, estimation);Score de spam (fournisseur);Liens vers les concurrents;Première vue",
    );
    expect(lines[1]).toBe("src.fr;a.com, b.com;2;41;7;3;2024-06-01");
    expect(lines[2]).toBe("'=cmd.fr;a.com;1;;;;");
    expect(lines[3]).toBe("");
  });

  it("nom de fichier sûr", () => {
    expect(linkGapExportFilename("Exemple.ci", new Date("2026-12-05T08:00:00Z"))).toBe("backlinks-ecart-liens-exemple.ci-2026-12-05.csv");
    expect(linkGapExportFilename('"\r\n', new Date("2026-12-05T08:00:00Z"))).toBe("backlinks-ecart-liens-site-2026-12-05.csv");
  });
});

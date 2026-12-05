import { describe, expect, it } from "vitest";
import { mergeInventory, type MergeInput } from "./merge";
import type { InventoryAuditFacts, InventoryGscFacts } from "./types";

const aud = (url: string, o: Partial<InventoryAuditFacts> = {}): InventoryAuditFacts => ({
  url, title: "T", wordCount: 300, depth: 1, inlinks: 2, statusCode: 200, indexable: true, ...o,
});
const g = (url: string, o: Partial<InventoryGscFacts> = {}): InventoryGscFacts & { url: string } => ({
  url, clicks28: 1, impressions28: 10, position28: 5, clicks90: 10, impressions90: 100, position90: 5,
  previousClicks90: 10, trend: 0, declining: false, ...o,
});
const base = (o: Partial<MergeInput> = {}): MergeInput => ({
  siteDomain: "e.com", auditPages: [], gsc: [], ga4: [], striking: [], cannibal: [],
  sources: { hasAudit: true, hasGsc: true, hasGa4: true }, ...o,
});

describe("mergeInventory", () => {
  it("fait l'union des trois sources, une ligne par clé", () => {
    const rows = mergeInventory(base({
      auditPages: [aud("https://www.e.com/a/"), aud("https://e.com/b")],
      gsc: [g("https://e.com/a"), g("https://e.com/c")],
      ga4: [{ landingPage: "/a", sessions90: 7, conversions90: 1 }, { landingPage: "/d", sessions90: 3, conversions90: 0 }],
    }));
    expect(rows.map((r) => r.path)).toEqual(["/a", "/b", "/c", "/d"]);
    const a = rows[0];
    expect(a.audit?.url).toBe("https://www.e.com/a/");
    expect(a.url).toBe("https://www.e.com/a/");
    expect(a.gsc?.clicks90).toBe(10);
    expect(a.ga4?.sessions90).toBe(7);
    expect(rows[2].audit).toBeNull();
    expect(rows[2].url).toBe("https://e.com/c");
    expect(rows[3].url).toBe("https://e.com/d");
    expect(rows[3].gsc).toBeNull();
  });
  it("somme les doublons Search Console, position pondérée, tendance et baisse recalculées", () => {
    const rows = mergeInventory(base({
      gsc: [
        g("https://e.com/a", { clicks90: 10, impressions90: 100, position90: 2, previousClicks90: 50, declining: false }),
        g("https://e.com/a/", { clicks90: 20, impressions90: 300, position90: 6, previousClicks90: 50, declining: false }),
      ],
    }));
    expect(rows).toHaveLength(1);
    const f = rows[0].gsc!;
    expect(f.clicks90).toBe(30);
    expect(f.impressions90).toBe(400);
    expect(f.position90).toBeCloseTo(5);
    expect(f.previousClicks90).toBe(100);
    expect(f.trend).toBeCloseTo(-0.7);
    expect(f.declining).toBe(true);
    expect(rows[0].status).toBe("a-rafraichir");
  });
  it("somme les doublons GA4", () => {
    const rows = mergeInventory(base({ ga4: [{ landingPage: "/a", sessions90: 2, conversions90: 1 }, { landingPage: "/a/", sessions90: 3, conversions90: 0 }] }));
    expect(rows[0].ga4).toEqual({ sessions90: 5, conversions90: 1 });
  });
  it("garde la ligne d'audit indexable au code 200", () => {
    const rows = mergeInventory(base({
      auditPages: [aud("http://e.com/a", { statusCode: 301, indexable: false }), aud("https://e.com/a", { title: "Bon" })],
    }));
    expect(rows[0].audit?.title).toBe("Bon");
  });
  it("répartit les signaux : cannibalisée, privilégiée, à portée de main", () => {
    const rows = mergeInventory(base({
      gsc: [g("https://e.com/a"), g("https://e.com/b")],
      striking: [{ query: "devis", page: "https://e.com/a/" }, { query: "x", page: null }],
      cannibal: [{ query: "prix", preferredPage: "https://e.com/a", pages: [{ page: "https://e.com/a" }, { page: "https://www.e.com/b/" }] }],
    }));
    const [a, b] = rows;
    expect(a.signals).toEqual({ strikingQueries: ["devis"], cannibalQueries: [], preferredFor: ["prix"] });
    expect(b.signals.cannibalQueries).toEqual(["prix"]);
    expect(b.status).toBe("a-fusionner");
    expect(a.status).toBe("a-renforcer");
  });
  it("sans Search Console : non évalué ; sans audit ni GA4 : lignes sans ces faits", () => {
    const rows = mergeInventory(base({ gsc: [], auditPages: [aud("https://e.com/a")], sources: { hasAudit: true, hasGsc: false, hasGa4: false } }));
    expect(rows[0].status).toBe("non-evalue");
    expect(rows[0].gsc).toBeNull();
    expect(rows[0].ga4).toBeNull();
  });
  it("accepte une Map pour Search Console et ignore les URL illisibles", () => {
    const m = new Map([["x", g("https://e.com/a")], ["y", g("")]]);
    expect(mergeInventory(base({ gsc: m }))).toHaveLength(1);
  });
});

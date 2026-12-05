import { describe, expect, it } from "vitest";
import { DECLINE_MIN_PREVIOUS_CLICKS, clicksTrend, inventoryStatus, isDecliningClicks } from "./status";
import type { InventoryAuditFacts, InventoryGscFacts, InventorySignals, InventorySources } from "./types";

const src: InventorySources = { hasAudit: true, hasGsc: true, hasGa4: true };
const noSig: InventorySignals = { strikingQueries: [], cannibalQueries: [], preferredFor: [] };
const audit = (o: Partial<InventoryAuditFacts> = {}): InventoryAuditFacts => ({
  url: "https://e.com/a", title: "A", wordCount: 500, depth: 1, inlinks: 3, statusCode: 200, indexable: true, ...o,
});
const gsc = (o: Partial<InventoryGscFacts> = {}): InventoryGscFacts => ({
  clicks28: 5, impressions28: 100, position28: 8, clicks90: 20, impressions90: 400, position90: 8,
  previousClicks90: 20, trend: 0, declining: false, ...o,
});
const run = (o: { audit?: InventoryAuditFacts | null; gsc?: InventoryGscFacts | null; signals?: Partial<InventorySignals> }, s = src) =>
  inventoryStatus({ audit: o.audit === undefined ? audit() : o.audit, gsc: o.gsc === undefined ? gsc() : o.gsc, signals: { ...noSig, ...o.signals } }, s);

describe("inventoryStatus", () => {
  it("non évalué sans Search Console, même si tout le reste est présent", () => {
    const r = run({ gsc: gsc({ declining: true }) }, { ...src, hasGsc: false });
    expect(r.status).toBe("non-evalue");
    expect(r.reasons).toEqual(["Search Console n'est pas reliée : impossible de juger le trafic."]);
  });
  it("à rafraîchir si en baisse, avec les chiffres", () => {
    const r = run({ gsc: gsc({ declining: true, clicks90: 70, previousClicks90: 120, trend: -0.4167 }) });
    expect(r.status).toBe("a-rafraichir");
    expect(r.reasons[0]).toBe("Clics en baisse de 42 % sur 90 jours (120 → 70).");
  });
  it("la baisse passe avant la cannibalisation", () => {
    const r = run({ gsc: gsc({ declining: true, trend: -0.5 }), signals: { cannibalQueries: ["x"], strikingQueries: ["y"] } });
    expect(r.status).toBe("a-rafraichir");
    expect(r.reasons).toHaveLength(3);
  });
  it("à fusionner, avec jusqu'à 3 requêtes citées", () => {
    const r = run({ signals: { cannibalQueries: ["a", "b", "c", "d", "e"], strikingQueries: ["z"] } });
    expect(r.status).toBe("a-fusionner");
    expect(r.reasons[0]).toContain("« a », « b », « c » et 2 autres");
    expect(r.reasons[0]).not.toContain("« d »");
  });
  it("à renforcer", () => {
    const r = run({ signals: { strikingQueries: ["devis"] } });
    expect(r.status).toBe("a-renforcer");
    expect(r.reasons[0]).toContain("« devis »");
  });
  it("sans trafic : audit sain et zéro impression, gsc null compte pour 0", () => {
    expect(run({ gsc: gsc({ impressions90: 0, clicks90: 0 }) }).status).toBe("sans-trafic");
    expect(run({ gsc: null }).status).toBe("sans-trafic");
    expect(run({ gsc: null, audit: audit({ statusCode: null }) }).status).toBe("sans-trafic");
  });
  it("pas « sans trafic » si non indexable ou en erreur", () => {
    const a = run({ gsc: null, audit: audit({ indexable: false }) });
    expect(a.status).toBe("a-surveiller");
    expect(a.reasons).toContain("La page n'est pas indexable.");
    const b = run({ gsc: null, audit: audit({ statusCode: 404 }) });
    expect(b.status).toBe("a-surveiller");
    expect(b.reasons.join(" ")).toContain("404");
  });
  it("performant si des clics", () => {
    const r = run({});
    expect(r.status).toBe("performant");
    expect(r.reasons[0]).toBe("20 clics sur 90 jours.");
  });
  it("à surveiller : visible sans clic, absente de l'audit", () => {
    const a = run({ gsc: gsc({ clicks90: 0, impressions90: 1200 }) });
    expect(a.status).toBe("a-surveiller");
    expect(a.reasons[0]).toContain("1 200 impressions");
    const b = run({ audit: null, gsc: null });
    expect(b.status).toBe("a-surveiller");
    expect(b.reasons).toContain("Absente du dernier audit du site.");
  });
  it("sans audit du tout (source absente), pas de « sans trafic » ni de « absente »", () => {
    const r = run({ audit: null, gsc: null }, { ...src, hasAudit: false });
    expect(r.status).toBe("a-surveiller");
    expect(r.reasons.join(" ")).not.toContain("audit");
  });
  it("ajoute la page à privilégier en raison secondaire", () => {
    const r = run({ signals: { preferredFor: ["prix"] } });
    expect(r.status).toBe("performant");
    expect(r.reasons.at(-1)).toBe("Aussi page à privilégier pour « prix ».");
  });
});

describe("tendance (règle unique de déclin)", () => {
  it("calcule la variation et la baisse", () => {
    expect(clicksTrend(5, 0)).toBeNull();
    expect(clicksTrend(70, 100)).toBeCloseTo(-0.3);
    expect(isDecliningClicks(70, 100)).toBe(true); // -30 clics et -30 %
    expect(isDecliningClicks(75, 100)).toBe(false); // -25 %
    expect(isDecliningClicks(0, 10)).toBe(false); // trop peu de clics avant
    expect(isDecliningClicks(15, 25)).toBe(true); // -10 clics et -40 % : seuils atteints
    expect(isDecliningClicks(22, 30)).toBe(false); // -8 clics seulement
  });
  it("expose le seuil de volume", () => {
    expect(DECLINE_MIN_PREVIOUS_CLICKS).toBe(20);
  });
});

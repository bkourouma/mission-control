import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

// Logique pure : la base n'est jamais touchée.
vi.mock("@/lib/db", () => ({ prisma: {} }));

const { lastAvailableDay, splitRange, safeErrorMessage, toGscRows, toDayTotals, BACKFILL_CHUNK_DAYS } = await import("@/lib/seo/gsc-import");

const row = (keys: string[], clicks = 1, impressions = 10) => ({ keys, clicks, impressions, ctr: clicks / impressions, position: 3.5 });

describe("dernière journée disponible", () => {
  it("prend le jour de Los Angeles moins 2 jours, pas celui de Paris", () => {
    // 20 oct. 2026 à 03 h à Paris = 19 oct. à 18 h à Los Angeles.
    expect(lastAvailableDay(new Date("2026-10-20T01:00:00Z"))).toBe("2026-10-17");
    expect(lastAvailableDay(new Date("2026-10-20T12:00:00Z"))).toBe("2026-10-18");
  });
});

describe("tranches de dates", () => {
  it("découpe sans trou ni chevauchement, de la plus ancienne à la plus récente", () => {
    const chunks = splitRange("2026-01-01", "2026-03-15", 30);
    expect(chunks[0]).toEqual({ from: "2026-01-01", to: "2026-01-30" });
    expect(chunks[1]).toEqual({ from: "2026-01-31", to: "2026-03-01" });
    expect(chunks.at(-1)).toEqual({ from: "2026-03-02", to: "2026-03-15" });
    expect(chunks).toHaveLength(3);
  });

  it("une plage plus courte qu'une tranche donne une seule tranche, une plage vide aucune", () => {
    expect(splitRange("2026-05-01", "2026-05-04", BACKFILL_CHUNK_DAYS)).toEqual([{ from: "2026-05-01", to: "2026-05-04" }]);
    expect(splitRange("2026-05-05", "2026-05-04", 30)).toEqual([]);
  });
});

describe("message d'échec", () => {
  it("reprend le message déjà traduit d'une HttpError", () => {
    expect(safeErrorMessage(new HttpError(502, "Google limite le nombre de requêtes : réessayez dans une minute."))).toBe("Google limite le nombre de requêtes : réessayez dans une minute.");
  });
  it("reste générique pour toute autre erreur, sans recopier son contenu", () => {
    const message = safeErrorMessage(new Error("clé privée -----BEGIN PRIVATE KEY----- SECRET"));
    expect(message).not.toMatch(/SECRET|PRIVATE/);
    expect(message).toMatch(/erreur interne/);
  });
});

describe("lignes GscRow", () => {
  it("normalise l'appareil (majuscules) et le pays (minuscules)", () => {
    const [r] = toGscRows("s1", [row(["2026-10-01", "audit seo", "https://exemple.com/a", "CIV", "mobile"], 4, 40)]);
    expect(r).toMatchObject({ siteId: "s1", date: "2026-10-01", query: "audit seo", page: "https://exemple.com/a", country: "civ", device: "MOBILE", clicks: 4, impressions: 40 });
  });

  it("dédoublonne les clés identiques et ignore les lignes incomplètes", () => {
    const k = ["2026-10-01", "q", "https://exemple.com/", "civ", "DESKTOP"];
    const rows = toGscRows("s1", [row(k, 1), row(k, 9), row(["2026-10-01", "q"]), row(["2026-10-02", "q", "https://exemple.com/", "civ", "DESKTOP"])]);
    expect(rows).toHaveLength(2);
    expect(rows[0].clicks).toBe(1);
  });

  it("arrondit les compteurs et neutralise les valeurs non finies", () => {
    const [r] = toGscRows("s1", [{ keys: ["2026-10-01", "q", "p", "civ", "DESKTOP"], clicks: 2.4, impressions: Number.NaN, ctr: Number.POSITIVE_INFINITY, position: 7 }]);
    expect(r).toMatchObject({ clicks: 2, impressions: 0, ctr: 0, position: 7 });
  });
});

describe("totaux journaliers", () => {
  it("ALL vient de la dimension date, les appareils de date + appareil ; un appareil inconnu est ignoré", () => {
    const totals = toDayTotals(
      [row(["2026-10-01"], 50, 500)],
      [row(["2026-10-01", "desktop"], 30, 300), row(["2026-10-01", "MOBILE"], 20, 200), row(["2026-10-01", "SMART_TV"], 1, 1)],
    );
    expect(totals.get("2026-10-01")!.map((t) => [t.device, t.clicks]).sort()).toEqual([["ALL", 50], ["DESKTOP", 30], ["MOBILE", 20]]);
  });
});

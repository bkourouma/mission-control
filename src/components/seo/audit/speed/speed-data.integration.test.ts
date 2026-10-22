import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isDurableFailure } from "./measure-logic";

/**
 * Chargeur de l'écran Vitesse contre une VRAIE base SQLite temporaire (aucun appel réseau).
 */

let dir: string;
let db: typeof import("@/lib/db");
let data: typeof import("./speed-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speed-data-"));
  const url = `file:${join(dir, "test.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  data = await import("./speed-data");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const HOME = "https://exemple.test/";
const TARIFS = "https://exemple.test/tarifs";

async function makeSite(archived = false): Promise<string> {
  const site = await db.prisma.site.create({
    data: { name: "Exemple", domain: "exemple.test", scopeValue: "exemple.test", archivedAt: archived ? new Date() : null },
  });
  return site.id;
}

async function measure(siteId: string, url: string, device: "MOBILE" | "DESKTOP", date: string, extra: { error?: string; labScore?: number } = {}) {
  await db.prisma.pageSpeedMeasure.create({
    data: {
      siteId,
      url,
      device,
      date,
      cruxLcpMs: extra.error ? null : 2100,
      cruxInpMs: extra.error ? null : 150,
      cruxCls: extra.error ? null : 0.05,
      cruxScope: extra.error ? null : "URL",
      labScore: extra.error ? null : (extra.labScore ?? 82),
      labLcpMs: extra.error ? null : 2400,
      error: extra.error ?? null,
    },
  });
}

describe("loadSpeed", () => {
  it("site sans mesure : synthèse vide, pas de détail", async () => {
    const siteId = await makeSite();
    const r = await data.loadSpeed(siteId, "MOBILE", null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.archived).toBe(false);
    expect(r.summary).not.toBeNull();
    expect(r.summary?.lastMeasuredAt).toBeNull();
    expect(r.summary?.perPage).toEqual([]);
    expect(r.detail).toBeNull();
  });

  it("site avec mesures : accueil et pages, deux appareils", async () => {
    const siteId = await makeSite();
    await measure(siteId, HOME, "MOBILE", "2026-10-21");
    await measure(siteId, HOME, "DESKTOP", "2026-10-21");
    await measure(siteId, TARIFS, "MOBILE", "2026-10-21", { labScore: 40 });
    const r = await data.loadSpeed(siteId, "MOBILE", null);
    expect(r.ok).toBe(true);
    if (!r.ok || !r.summary) throw new Error("synthèse attendue");
    expect(r.summary.overview.home.mobile?.url).toBe(HOME);
    expect(r.summary.overview.home.desktop?.url).toBe(HOME);
    expect(r.summary.overview.pages.map((p) => p.url)).toEqual([TARIFS]);
    expect(r.summary.devices.MOBILE.measuredPages).toBe(2);
    expect(r.summary.devices.DESKTOP.measuredPages).toBe(1);
    expect(r.summary.lastMeasuredAt).not.toBeNull();
    expect(r.detail).toBeNull();
  });

  it("page connue : détail et historique de l'appareil demandé", async () => {
    const siteId = await makeSite();
    await measure(siteId, TARIFS, "MOBILE", "2026-10-20", { labScore: 70 });
    await measure(siteId, TARIFS, "MOBILE", "2026-10-21", { labScore: 75 });
    await measure(siteId, TARIFS, "DESKTOP", "2026-10-21", { labScore: 95 });
    const r = await data.loadSpeed(siteId, "MOBILE", TARIFS);
    expect(r.ok).toBe(true);
    if (!r.ok || !r.detail) throw new Error("détail attendu");
    expect(r.detail.reading?.date).toBe("2026-10-21");
    expect(r.detail.reading?.device).toBe("MOBILE");
    expect(r.detail.history.map((h) => h.date)).toEqual(["2026-10-20", "2026-10-21"]);
    expect(r.detail.history.map((h) => h.labScore)).toEqual([70, 75]);
  });

  it("page inconnue : pas de détail", async () => {
    const siteId = await makeSite();
    await measure(siteId, HOME, "MOBILE", "2026-10-21");
    const r = await data.loadSpeed(siteId, "MOBILE", "https://exemple.test/inconnue");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.summary).not.toBeNull();
    expect(r.detail).toBeNull();
  });

  it("site inconnu : synthèse nulle (la page répond « introuvable »)", async () => {
    const r = await data.loadSpeed("site-inexistant", "MOBILE", null);
    expect(r).toEqual({ ok: true, archived: false, summary: null, detail: null });
  });

  it("site archivé : archived vrai", async () => {
    const siteId = await makeSite(true);
    await measure(siteId, HOME, "MOBILE", "2026-10-21");
    const r = await data.loadSpeed(siteId, "MOBILE", null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.archived).toBe(true);
    expect(r.summary).not.toBeNull();
  });

  it("erreur de lecture : état d'échec, jamais d'exception", async () => {
    const siteId = await makeSite();
    vi.spyOn(db.prisma.site, "findUnique").mockRejectedValue(new Error("base indisponible"));
    await expect(data.loadSpeed(siteId, "MOBILE", null)).resolves.toEqual({ ok: false });
  });

  it("échec durable : trois jours d'erreur consécutifs", async () => {
    const siteId = await makeSite();
    await measure(siteId, TARIFS, "MOBILE", "2026-10-18", { error: "Page injoignable" });
    await measure(siteId, TARIFS, "MOBILE", "2026-10-19", { error: "Page injoignable" });
    await measure(siteId, TARIFS, "MOBILE", "2026-10-20", { error: "Page injoignable" });
    const r = await data.loadSpeed(siteId, "MOBILE", TARIFS);
    expect(r.ok).toBe(true);
    if (!r.ok || !r.detail) throw new Error("détail attendu");
    expect(r.detail.history).toHaveLength(3);
    expect(isDurableFailure(r.detail.history)).toBe(true);
    expect(r.detail.reading?.error).toBe("Page injoignable");
  });

  it("un seul jour d'erreur n'est pas un échec durable", async () => {
    const siteId = await makeSite();
    await measure(siteId, TARIFS, "MOBILE", "2026-10-19");
    await measure(siteId, TARIFS, "MOBILE", "2026-10-20", { error: "Page injoignable" });
    const r = await data.loadSpeed(siteId, "MOBILE", TARIFS);
    if (!r.ok || !r.detail) throw new Error("détail attendu");
    expect(isDurableFailure(r.detail.history)).toBe(false);
  });
});

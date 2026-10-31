import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_DETAIL_MAX_CHARS, EVENT_MESSAGE_MAX_CHARS } from "./types";

/** Journal des actions de l'autopilote contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let j: typeof import("./journal");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autojournal-"));
  const url = toUrl(join(dir, "journal.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  j = await import("./journal");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
let n = 0;
const mkReco = (siteId: string) => db.prisma.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `f${++n}`, title: "Reco" } });

const T0 = new Date("2026-10-31T10:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

describe("recordEvent", () => {
  it("enregistre avec les valeurs par défaut", async () => {
    const ev = await j.recordEvent({ type: "PASS_TRIGGERED", message: "Passage lancé." }, T0);
    expect(ev).toMatchObject({ type: "PASS_TRIGGERED", actor: "AUTOPILOT", severity: "INFO", rule: null, siteId: null, recommendationId: null, detail: null, costUsd: null, prUrl: null, message: "Passage lancé.", createdAt: T0 });
  });

  it("enregistre tous les champs, detail en JSON", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    const ev = await j.recordEvent(
      { type: "APPROVAL_SKIPPED", siteId: s.id, recommendationId: r.id, actor: "SYSTEM", rule: "CAP_SITE_BUDGET", severity: "WARNING", message: "Budget atteint.", detail: { spent: 31.2, list: [1, 2] }, costUsd: 0.25, prUrl: "https://github.com/x/y/pull/3" },
      T0,
    );
    expect(ev).toMatchObject({ siteId: s.id, recommendationId: r.id, actor: "SYSTEM", rule: "CAP_SITE_BUDGET", severity: "WARNING", costUsd: 0.25, prUrl: "https://github.com/x/y/pull/3" });
    expect(JSON.parse(ev!.detail!)).toEqual({ spent: 31.2, list: [1, 2] });
  });

  it("masque les secrets et borne message et détail", async () => {
    const ev = await j.recordEvent(
      {
        type: "MERGE_BLOCKED",
        message: `Jeton ghp_abcdefghijklmnopqrstuvwxyz0123456789 ${"m".repeat(900)}`,
        detail: { texte: `${"d".repeat(6000)}`, jeton: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
      },
      T0,
    );
    expect(ev!.message.length).toBeLessThanOrEqual(EVENT_MESSAGE_MAX_CHARS);
    expect(ev!.message).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(ev!.detail!.length).toBeLessThanOrEqual(EVENT_DETAIL_MAX_CHARS);
    const court = await j.recordEvent({ type: "MERGE_BLOCKED", message: "x", detail: { jeton: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" } }, T0);
    expect(court!.detail).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("ne lève jamais : une erreur (site inexistant, clé étrangère) renvoie null et trace une erreur masquée", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const ev = await j.recordEvent({ type: "EVENT_DETECTED", siteId: "absent", message: "x" }, T0);
      expect(ev).toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await db.prisma.autopilotEvent.count()).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("un detail non sérialisable (cycle) ne fait pas échouer l'écriture", async () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const ev = await j.recordEvent({ type: "EVENT_DETECTED", message: "x", detail: cycle }, T0);
    expect(ev).not.toBeNull();
  });

  it("la suppression du site supprime ses événements, celle de la recommandation met recommendationId à NULL", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    const ev = await j.recordEvent({ type: "AUTO_APPROVED", siteId: s.id, recommendationId: r.id, message: "x" }, T0);
    await db.prisma.seoRecommendation.delete({ where: { id: r.id } });
    expect((await db.prisma.autopilotEvent.findUnique({ where: { id: ev!.id } }))!.recommendationId).toBeNull();
    await db.prisma.site.delete({ where: { id: s.id } });
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });
});

describe("listEvents", () => {
  it("plus récent d'abord, départage par id, total indépendant de la limite", async () => {
    for (let i = 0; i < 5; i++) await j.recordEvent({ type: "PASS_TRIGGERED", message: `m${i}` }, at(i));
    const a = await j.recordEvent({ type: "PASS_TRIGGERED", message: "même instant 1" }, at(10));
    const b = await j.recordEvent({ type: "PASS_TRIGGERED", message: "même instant 2" }, at(10));
    const { items, total } = await j.listEvents({ limit: 3 });
    expect(total).toBe(7);
    expect(items).toHaveLength(3);
    const [x, y] = [a!.id, b!.id].sort().reverse();
    expect(items.slice(0, 2).map((i) => i.id)).toEqual([x, y]);
    expect(items[2]!.message).toBe("m4");
  });

  it("limite : 50 par défaut, bornée de 1 à 200", async () => {
    for (let i = 0; i < 55; i++) await db.prisma.autopilotEvent.create({ data: { type: "PASS_TRIGGERED", message: "x", createdAt: at(i) } });
    expect((await j.listEvents({})).items).toHaveLength(50);
    expect((await j.listEvents({ limit: 0 })).items).toHaveLength(1);
    expect((await j.listEvents({ limit: 1000 })).items).toHaveLength(55);
    expect((await j.listEvents({ limit: 1000 })).total).toBe(55);
  });

  it("filtres : site, recommandation, types, gravités, période, before", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const r = await mkReco(a.id);
    await j.recordEvent({ type: "AUTO_APPROVED", siteId: a.id, recommendationId: r.id, message: "1" }, at(0));
    await j.recordEvent({ type: "MERGED", siteId: a.id, recommendationId: r.id, message: "2", severity: "WARNING" }, at(10));
    await j.recordEvent({ type: "ROLLBACK_FAILED", siteId: a.id, message: "3", severity: "CRITICAL" }, at(20));
    await j.recordEvent({ type: "MERGED", siteId: b.id, message: "4" }, at(30));

    expect((await j.listEvents({ siteId: a.id })).total).toBe(3);
    expect((await j.listEvents({ recommendationId: r.id })).items.map((i) => i.message)).toEqual(["2", "1"]);
    expect((await j.listEvents({ types: ["MERGED"] })).items.map((i) => i.message)).toEqual(["4", "2"]);
    expect((await j.listEvents({ severities: ["WARNING", "CRITICAL"] })).items.map((i) => i.message)).toEqual(["3", "2"]);
    expect((await j.listEvents({ from: at(10), to: at(20) })).items.map((i) => i.message)).toEqual(["3", "2"]);
    const page = await j.listEvents({ before: at(20) });
    expect(page.items.map((i) => i.message)).toEqual(["2", "1"]);
    expect(page.total).toBe(4);
    expect((await j.listEvents({ types: [] })).total).toBe(4);
  });
});

describe("hasEventSince", () => {
  it("cherche par type, règle, site et date", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    await j.recordEvent({ type: "APPROVAL_SKIPPED", siteId: a.id, rule: "CAP_OPEN_PRS", message: "x" }, at(0));
    const f = (over: Partial<Parameters<typeof j.hasEventSince>[0]> = {}) => j.hasEventSince({ type: "APPROVAL_SKIPPED", since: at(-1), ...over });
    expect(await f()).toBe(true);
    expect(await f({ siteId: a.id, rule: "CAP_OPEN_PRS" })).toBe(true);
    expect(await f({ siteId: a.id, rule: "CAP_SITE_BUDGET" })).toBe(false);
    expect(await f({ siteId: b.id })).toBe(false);
    expect(await f({ since: at(1) })).toBe(false);
    expect(await f({ since: at(0) })).toBe(true);
    expect(await f({ type: "MERGED" } as never)).toBe(false);
  });
});

describe("monthlyEventCost", () => {
  it("additionne les coûts du mois UTC, par site ou tous sites", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const octobre = new Date("2026-10-31T23:59:59.000Z");
    await j.recordEvent({ type: "VERIFY_OK", siteId: a.id, message: "x", costUsd: 0.5 }, new Date("2026-10-01T00:00:00.000Z"));
    await j.recordEvent({ type: "VERIFY_OK", siteId: a.id, message: "x", costUsd: 1.25 }, octobre);
    await j.recordEvent({ type: "VERIFY_OK", siteId: b.id, message: "x", costUsd: 2 }, T0);
    await j.recordEvent({ type: "VERIFY_OK", siteId: a.id, message: "sans coût" }, T0);
    await j.recordEvent({ type: "VERIFY_OK", siteId: a.id, message: "mois précédent", costUsd: 9 }, new Date("2026-09-30T23:59:59.000Z"));
    await j.recordEvent({ type: "VERIFY_OK", siteId: a.id, message: "mois suivant", costUsd: 7 }, new Date("2026-11-01T00:00:00.000Z"));
    expect(await j.monthlyEventCost(a.id, T0)).toBeCloseTo(1.75);
    expect(await j.monthlyEventCost(b.id, T0)).toBeCloseTo(2);
    expect(await j.monthlyEventCost(null, T0)).toBeCloseTo(3.75);
    expect(await j.monthlyEventCost("absent", T0)).toBe(0);
  });
});

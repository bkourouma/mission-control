import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import type { UmamiClient } from "@/lib/umami";

/** Synchronisation contre une VRAIE base SQLite temporaire ; client Umami simulé, `fetch` interdit. */

let dir: string;
let db: typeof import("@/lib/db");
let sync: typeof import("./sync");

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Appel réseau interdit dans ce test."); }));
  dir = mkdtempSync(join(tmpdir(), "mc-airef-sync-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sync = await import("./sync");
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAiReferralDay.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-12-05T10:00:00Z");
let n = 0;
const mkSite = (data: Record<string, unknown> = {}) => {
  n++;
  return db.prisma.site.create({ data: { name: `S${n}`, domain: `s${n}.com`, scopeValue: `s${n}.com`, umamiWebsiteId: `web-${n}`, ...data } });
};

function fakeClient(byDay: (startAt: number) => { x: string | null; y: number }[] | Error) {
  const calls: { path: string; params: Record<string, string | number> }[] = [];
  const client: UmamiClient = {
    async get<T>(path: string, params: Record<string, string | number> = {}) {
      calls.push({ path, params });
      const r = byDay(Number(params.startAt));
      if (r instanceof Error) throw r;
      return r as unknown as T;
    },
  };
  return { client, calls };
}

describe("syncAiReferrals", () => {
  it("premier passage : 30 jours, un appel referrer par jour UTC, écriture par assistant", async () => {
    const s = await mkSite();
    const { client, calls } = fakeClient(() => [{ x: "chatgpt.com", y: 4 }, { x: "chat.openai.com", y: 1 }, { x: "google.com", y: 100 }, { x: "claude.ai", y: 2 }]);
    const res = await sync.syncAiReferrals(s.id, { now: NOW, client });
    expect(res).toMatchObject({ status: "ok", daysRequested: 30, daysSynced: 30, visits: 7 * 30 });
    expect(calls).toHaveLength(30);
    expect(calls[0].path).toBe(`/api/websites/${s.umamiWebsiteId}/metrics`);
    expect(calls[0].params).toMatchObject({ type: "referrer", limit: sync.REFERRER_LIMIT, startAt: Date.UTC(2026, 10, 6) });
    expect(calls[29].params).toMatchObject({ startAt: Date.UTC(2026, 11, 5), endAt: NOW.getTime() });
    expect(calls[0].params.endAt).toBe(Date.UTC(2026, 10, 7) - 1);
    const row = await db.prisma.seoAiReferralDay.findUnique({ where: { siteId_day_source: { siteId: s.id, day: "2026-12-05", source: "chatgpt" } } });
    expect(row?.visits).toBe(5);
    expect(await db.prisma.seoAiReferralDay.count()).toBe(60);
  });

  it("relecture idempotente, remplacement et remise à 0 d'une source disparue ; ensuite 3 jours", async () => {
    const s = await mkSite();
    await sync.syncAiReferrals(s.id, { now: NOW, client: fakeClient(() => [{ x: "chatgpt.com", y: 4 }, { x: "claude.ai", y: 2 }]).client, days: 2 });
    await sync.syncAiReferrals(s.id, { now: NOW, client: fakeClient(() => [{ x: "chatgpt.com", y: 4 }, { x: "claude.ai", y: 2 }]).client, days: 2 });
    expect(await db.prisma.seoAiReferralDay.count()).toBe(4);
    const { client, calls } = fakeClient(() => [{ x: "chatgpt.com", y: 9 }]);
    const res = await sync.syncAiReferrals(s.id, { now: NOW, client });
    expect(calls).toHaveLength(3);
    expect(res.daysRequested).toBe(3);
    const get = (day: string, source: string) => db.prisma.seoAiReferralDay.findUnique({ where: { siteId_day_source: { siteId: s.id, day, source } } });
    expect((await get("2026-12-05", "chatgpt"))?.visits).toBe(9);
    expect((await get("2026-12-05", "claude"))?.visits).toBe(0);
    expect(await db.prisma.seoAiReferralDay.count()).toBe(5);
  });

  it("borne à 90 jours", async () => {
    const s = await mkSite();
    const { client, calls } = fakeClient(() => []);
    const res = await sync.syncAiReferrals(s.id, { now: NOW, client, days: 500 });
    expect(res.daysRequested).toBe(90);
    expect(calls).toHaveLength(90);
    expect(await db.prisma.seoAiReferralDay.count()).toBe(0);
  });

  it("erreur Umami : résumé d'erreur, pas d'exception, jours déjà lus conservés", async () => {
    const s = await mkSite();
    let i = 0;
    const { client } = fakeClient(() => (++i > 2 ? new HttpError(502, "Umami est injoignable.") : [{ x: "claude.ai", y: 1 }]));
    const res = await sync.syncAiReferrals(s.id, { now: NOW, client, days: 5 });
    expect(res).toMatchObject({ status: "error", daysSynced: 2, error: "Umami est injoignable." });
    expect(await db.prisma.seoAiReferralDay.count()).toBe(2);
    const generic = await sync.syncAiReferrals(s.id, { now: NOW, days: 1, client: fakeClient(() => new Error("secret interne")).client });
    expect(generic.status).toBe("error");
    expect(generic.error).not.toMatch(/secret/);
  });

  it("Umami non configuré, site non relié, inconnu, archivé : statuts sans exception ni écriture", async () => {
    const s = await mkSite();
    expect((await sync.syncAiReferrals(s.id, { now: NOW, client: null })).status).toBe("not_configured");
    const unlinked = await mkSite({ umamiWebsiteId: null });
    const { client, calls } = fakeClient(() => []);
    expect((await sync.syncAiReferrals(unlinked.id, { now: NOW, client })).status).toBe("not_linked");
    expect((await sync.syncAiReferrals("nope", { now: NOW, client })).status).toBe("not_found");
    const archived = await mkSite({ archivedAt: new Date() });
    expect((await sync.syncAiReferrals(archived.id, { now: NOW, client })).status).toBe("archived");
    expect(calls).toHaveLength(0);
  });
});

describe("syncAllAiReferrals", () => {
  it("séquentiel, ignore archivés et non reliés, une erreur n'arrête pas les autres", async () => {
    const a = await mkSite();
    const b = await mkSite();
    await mkSite({ umamiWebsiteId: null });
    await mkSite({ archivedAt: new Date() });
    const { client } = fakeClient(() => [{ x: "perplexity.ai", y: 1 }]);
    const failing: UmamiClient = {
      async get<T>(path: string, params?: Record<string, string | number>) {
        if (path.includes(a.umamiWebsiteId!)) throw new HttpError(502, "panne");
        return client.get<T>(path, params);
      },
    };
    const out = await sync.syncAllAiReferrals(NOW, failing);
    expect(out).toHaveLength(2);
    expect(out.find((r) => r.siteId === a.id)?.status).toBe("error");
    expect(out.find((r) => r.siteId === b.id)?.status).toBe("ok");
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AiSpendStatus, AiState } from "@/lib/seo/ai/client";

/** Route /api/seo/[siteId]/ia contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
const savedKey = process.env.OPENROUTER_API_KEY;
const FAKE_KEY = "sk-or-cle-factice-ne-doit-jamais-sortir";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-iaroute-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
  if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = savedKey;
});

beforeEach(async () => {
  delete process.env.OPENROUTER_API_KEY;
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, siteId: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo/${siteId}/ia`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(siteId: string) => ({ params: Promise.resolve({ siteId }) }) as unknown as T;
const get = (siteId: string) => route.GET(req("GET", siteId), ctx<Parameters<typeof route.GET>[1]>(siteId));
const patch = (siteId: string, body?: unknown) => route.PATCH(req("PATCH", siteId, body), ctx<Parameters<typeof route.PATCH>[1]>(siteId));
const mkSite = () => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });

interface Body {
  state: AiState;
  spend: AiSpendStatus;
  error?: string;
}

describe("route réglages IA", () => {
  it("sans clé : configured false avec message, plafond par défaut, pas de cache", async () => {
    const site = await mkSite();
    const res = await get(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Body;
    expect(body.state.configured).toBe(false);
    expect(body.state.message).toEqual(expect.any(String));
    expect(body.spend).toMatchObject({ capUsd: 30, spentUsd: 0, callCount: 0 });
  });

  it("avec une clé factice : configured true, la clé ne figure jamais dans la réponse", async () => {
    const site = await mkSite();
    process.env.OPENROUTER_API_KEY = FAKE_KEY;
    const res = await get(site.id);
    const text = await res.text();
    expect(text).not.toContain(FAKE_KEY);
    expect((JSON.parse(text) as Body).state).toMatchObject({ configured: true, message: null });
    expect(await (await patch(site.id, { capUsd: 10 })).text()).not.toContain(FAKE_KEY);
  });

  it("PATCH : plafond enregistré et arrondi au centime", async () => {
    const site = await mkSite();
    const body = (await (await patch(site.id, { capUsd: 12.345 })).json()) as Body;
    expect(body.spend.capUsd).toBe(12.35);
    expect(((await (await get(site.id)).json()) as Body).spend.capUsd).toBe(12.35);
    expect(((await (await patch(site.id, { capUsd: 1000 })).json()) as Body).spend.capUsd).toBe(1000);
  });

  it.each([0, -1, 1001])("PATCH %s : 400 avec message français, plafond inchangé", async (capUsd) => {
    const site = await mkSite();
    const res = await patch(site.id, { capUsd });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Body).error).toContain("plafond");
    expect(((await (await get(site.id)).json()) as Body).spend.capUsd).toBe(30);
  });

  it("PATCH : corps non numérique, chaîne, vide ou illisible : 400", async () => {
    const site = await mkSite();
    expect((await patch(site.id, { capUsd: "abc" })).status).toBe(400);
    expect((await patch(site.id, { capUsd: "12" })).status).toBe(400);
    expect((await patch(site.id, {})).status).toBe(400);
    expect((await patch(site.id, "pas du json")).status).toBe(400);
  });

  it("site inconnu : 404", async () => {
    expect((await get("inconnu")).status).toBe(404);
    expect((await patch("inconnu", { capUsd: 10 })).status).toBe(404);
  });

  it("dépense du mois lue après insertion d'une ligne", async () => {
    const site = await mkSite();
    const month = new Date().toISOString().slice(0, 7);
    await db.prisma.seoAiSpend.create({
      data: { month, usage: "brief", model: "test/modele", inputTokens: 10, outputTokens: 5, cachedTokens: 0, costUsd: 1.25, costSource: "reported", siteId: site.id },
    });
    const body = (await (await get(site.id)).json()) as Body;
    expect(body.spend).toMatchObject({ month, spentUsd: 1.25, callCount: 1, byUsage: { brief: 1.25 }, level: "ok" });
  });
});

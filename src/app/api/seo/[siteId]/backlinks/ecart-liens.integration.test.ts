import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBacklinksIntersectionClient } from "@/lib/dataforseo/backlinks-intersection";
import { createMemorySpendLedger, type MemorySpendLedger } from "@/lib/dataforseo/spend";
import type { TransportRequest, TransportResponse } from "@/lib/dataforseo/transport";
import type { BacklinksDeps } from "@/lib/seo/backlinks/deps";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";

/**
 * Routes /api/seo/[siteId]/backlinks/ecart-liens(/export) contre une VRAIE base SQLite temporaire. Seul le transport
 * HTTP de DataForSEO est simulé : le vrai client d'intersection tourne (plafond, compteur, analyse), aucun réseau.
 */

const state: { deps: BacklinksDeps } = { deps: null as never };

vi.mock("@/lib/seo/backlinks/deps", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/backlinks/deps")>();
  return { ...original, defaultBacklinksDeps: () => state.deps };
});

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./ecart-liens/route");
let exportRoute: typeof import("./ecart-liens/export/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bl-gap-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./ecart-liens/route");
  exportRoute = await import("./ecart-liens/export/route");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-12-05T12:00:00Z");
let siteId: string;
let calls: TransportRequest[];
let ledger: MemorySpendLedger;
/** Réponse simulée par concurrent (clé = targets["1"]). */
let responder: (competitor: string) => TransportResponse;

function ok(items: unknown[], cost = 0.0351, total = items.length): TransportResponse {
  return {
    status: 200,
    json: { status_code: 20000, status_message: "Ok.", tasks: [{ id: "t-1", status_code: 20000, status_message: "Ok.", cost, result: [{ total_count: total, items }] }] },
  };
}

const source = (target: string, rank: number | null, spam?: number) => ({
  domain_intersection: { "1": { type: "backlinks_domain_intersection", target, rank, backlinks: 2, first_seen: "2025-01-01 00:00:00 +00:00", ...(spam === undefined ? {} : { backlinks_spam_score: spam }) } },
});

const DEFAULT_RESPONSES: Record<string, TransportResponse> = {
  "rival.com": ok([source("annuaire.ci", 400, 5), source("presse.ci", 700)]),
  "autre.com": ok([source("annuaire.ci", 400), source("blog.fr", null)], 0.0349),
};

function useDeps(opts: { configured?: boolean; capUsd?: number } = {}) {
  ledger = createMemorySpendLedger();
  const transport = async (req: TransportRequest): Promise<TransportResponse> => {
    calls.push(req);
    const competitor = ((req.body as Array<{ targets: Record<string, string> }>)[0]?.targets["1"]) ?? "";
    return responder(competitor);
  };
  const capUsd = opts.capUsd ?? 50;
  const client = opts.configured === false ? null : createBacklinksIntersectionClient({ ledger, transport, capUsd, now: () => NOW });
  state.deps = {
    cache: createMemoryKeywordCache(),
    ledger,
    client: () => null,
    intersection: () => client,
    now: () => NOW,
    capUsd,
  };
}

async function addCompetitors(...domains: string[]) {
  for (const domain of domains) await db.prisma.siteCompetitor.create({ data: { siteId, domain } });
}

beforeEach(async () => {
  calls = [];
  responder = (c) => DEFAULT_RESPONSES[c] ?? ok([]);
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } })).id;
  useDeps();
});

const BASE = "http://localhost/api/seo";
type Ctx = Parameters<typeof route.GET>[1];
type ExportCtx = Parameters<typeof exportRoute.GET>[1];
const ctx = () => ({ params: Promise.resolve({ siteId }) }) as unknown as Ctx;
const exportCtx = () => ({ params: Promise.resolve({ siteId }) }) as unknown as ExportCtx;
const get = () => route.GET(new Request(`${BASE}/${siteId}/backlinks/ecart-liens`), ctx());
const post = (body: unknown) => route.POST(new Request(`${BASE}/${siteId}/backlinks/ecart-liens`, { method: "POST", body: JSON.stringify(body) }), ctx());
const getExport = () => exportRoute.GET(new Request(`${BASE}/${siteId}/backlinks/ecart-liens/export`), exportCtx());

describe("GET /backlinks/ecart-liens", () => {
  it("devis sans aucun appel ; non configuré lisible ; site inconnu 404", async () => {
    await addCompetitors("https://www.Rival.com", "autre.com", "exemple.com");
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ status: "needs_call", data: null, collectedAt: null, quote: { payableUsd: 0.07, allCached: false, exceedsCap: false, remainingUsd: 50 } });
    expect(body.quote.lines.map((l: { id: string }) => l.id)).toEqual(["rival.com", "autre.com"]);

    useDeps({ configured: false });
    expect(await (await get()).json()).toMatchObject({ status: "not_configured" });

    const unknown = await route.GET(new Request(`${BASE}/inconnu/backlinks/ecart-liens`), { params: Promise.resolve({ siteId: "inconnu" }) } as unknown as Ctx);
    expect(unknown.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("site sans concurrent : no_competitors, POST sans appel", async () => {
    expect(await (await get()).json()).toMatchObject({ status: "no_competitors", data: null, quote: { payableUsd: 0, lines: [] } });
    const run = await post({ maxCostUsd: 0 });
    expect(run.status).toBe(200);
    expect(await run.json()).toMatchObject({ status: "no_competitors", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe("POST /backlinks/ecart-liens", () => {
  it("facture un appel par concurrent, met en cache, fusionne ; le second POST est servi par le cache (0 $)", async () => {
    await addCompetitors("rival.com", "autre.com");
    const res = await post({ maxCostUsd: 0.07 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ready", costUsd: 0.07, collectedAt: NOW.toISOString(), quote: { allCached: true, payableUsd: 0 } });
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => (c.body as Array<Record<string, unknown>>)[0])).toEqual([
      expect.objectContaining({ targets: { "1": "rival.com" }, exclude_targets: ["exemple.com"], limit: 500, include_subdomains: true, exclude_internal_backlinks: true }),
      expect.objectContaining({ targets: { "1": "autre.com" }, exclude_targets: ["exemple.com"] }),
    ]);
    expect(ledger.entries.map((e) => [e.service, e.costUsd])).toEqual([
      ["backlinks", 0.0351],
      ["backlinks", 0.0349],
    ]);
    expect(body.data.rows).toEqual([
      expect.objectContaining({ domain: "annuaire.ci", competitors: ["rival.com", "autre.com"], competitorCount: 2, authority: 40, spamScore: 5, backlinks: 4 }),
      expect.objectContaining({ domain: "presse.ci", competitorCount: 1, authority: 70, spamScore: null }),
      expect.objectContaining({ domain: "blog.fr", competitorCount: 1, authority: null }),
    ]);

    const again = await post({ maxCostUsd: 0 });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: "ready", costUsd: 0 });
    expect(calls).toHaveLength(2);
    expect(await (await get()).json()).toMatchObject({ status: "ready", data: { missing: [] } });
    expect(calls).toHaveLength(2);
  });

  it("actualiser : coût plein exigé, chaque concurrent refacturé", async () => {
    await addCompetitors("rival.com");
    await post({ maxCostUsd: 0.035 });
    const short = await post({ maxCostUsd: 0, actualiser: true });
    expect(short.status).toBe(409);
    expect(await short.json()).toMatchObject({ code: "cost_changed" });
    expect(calls).toHaveLength(1);
    const res = await post({ maxCostUsd: 0.035, actualiser: true });
    expect(await res.json()).toMatchObject({ status: "ready", costUsd: 0.0351 });
    expect(calls).toHaveLength(2);
  });

  it("corps invalide 400 ; coût changé 409 cost_changed ; rien n'est envoyé", async () => {
    await addCompetitors("rival.com");
    expect((await post({})).status).toBe(400);
    expect((await post({ maxCostUsd: -1 })).status).toBe(400);
    const changed = await post({ maxCostUsd: 0.01 });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "cost_changed" });
    expect(calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it("plafond : 402 cap_reached, rien n'est envoyé ni facturé ; le GET l'annonce", async () => {
    await addCompetitors("rival.com", "autre.com");
    useDeps({ capUsd: 0.05 });
    const res = await post({ maxCostUsd: 1 });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "cap_reached" });
    expect(await (await get()).json()).toMatchObject({ status: "cap_reached" });
    expect(calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it("plafond atteint en cours de route (dépense d'ailleurs) : le client refuse AVANT l'envoi, le premier concurrent reste en cache", async () => {
    await addCompetitors("rival.com", "autre.com");
    useDeps({ capUsd: 0.1 });
    // Une autre dépense arrive pendant le premier appel : le second dépasse le plafond.
    responder = (c) => {
      if (c === "rival.com") void ledger.record({ service: "serp_task_post", costUsd: 0.05, at: NOW });
      return DEFAULT_RESPONSES[c]!;
    };
    const res = await post({ maxCostUsd: 0.07 });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "cap_reached" });
    expect(calls).toHaveLength(1);
    const after = await (await get()).json();
    expect(after.data.missing).toEqual(["autre.com"]);
    expect(after.quote.payableUsd).toBe(0.035);
  });

  it("identifiants absents 503 not_configured ; site archivé 409 site_archived", async () => {
    await addCompetitors("rival.com");
    useDeps({ configured: false });
    const nc = await post({ maxCostUsd: 5 });
    expect(nc.status).toBe(503);
    expect(await nc.json()).toMatchObject({ code: "not_configured" });

    useDeps();
    await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });
    const ar = await post({ maxCostUsd: 5 });
    expect(ar.status).toBe(409);
    expect(await ar.json()).toMatchObject({ code: "site_archived" });
    expect(calls).toHaveLength(0);
  });

  it("souscription absente sur le 2e concurrent : 403, le 1er reste en cache et n'est jamais repayé", async () => {
    await addCompetitors("rival.com", "autre.com");
    responder = (c) =>
      c === "autre.com"
        ? { status: 200, json: { status_code: 20000, tasks: [{ id: "t-2", status_code: 40204, status_message: "Access denied.", cost: 0, result: null }] } }
        : DEFAULT_RESPONSES[c]!;
    const res = await post({ maxCostUsd: 0.07 });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "subscription_missing", error: expect.stringContaining("Subscriptions") });
    expect(calls).toHaveLength(2);

    const partial = await (await get()).json();
    expect(partial).toMatchObject({ status: "needs_call", quote: { payableUsd: 0.035 }, data: { missing: ["autre.com"] } });
    expect(partial.data.rows.map((r: { domain: string }) => r.domain)).toEqual(["presse.ci", "annuaire.ci"]);

    responder = (c) => DEFAULT_RESPONSES[c]!;
    const retry = await post({ maxCostUsd: 0.035 });
    expect(await retry.json()).toMatchObject({ status: "ready", costUsd: 0.0349 });
    expect(calls.map((c) => (c.body as Array<{ targets: Record<string, string> }>)[0]!.targets["1"])).toEqual(["rival.com", "autre.com", "autre.com"]);
  });

  it("réponse payée mais illisible : 502 explicite, dépense enregistrée, rien en cache", async () => {
    await addCompetitors("rival.com");
    responder = () => ({ status: 200, json: { status_code: 20000, tasks: [{ id: "t-3", status_code: 20000, cost: 0.035, result: [{ items: "?" }] }] } });
    const res = await post({ maxCostUsd: 0.035 });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "unexpected", error: expect.stringMatching(/Inutile de relancer/) });
    expect(ledger.entries).toHaveLength(1);
    expect(await (await get()).json()).toMatchObject({ status: "needs_call", data: null });
  });
});

describe("GET /backlinks/ecart-liens/export", () => {
  it("409 no_data sans données ; CSV après l'analyse, sans nouvel appel", async () => {
    await addCompetitors("rival.com", "autre.com");
    const none = await getExport();
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ code: "no_data" });

    await post({ maxCostUsd: 0.07 });
    const res = await getExport();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toContain("backlinks-ecart-liens-exemple.com-2026-12-05.csv");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const text = await res.text();
    expect(text.split("\r\n")[1]).toBe("annuaire.ci;rival.com, autre.com;2;40;5;4;2025-01-01");
    expect(calls).toHaveLength(2);
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Routes d'audit enchaînées contre une VRAIE base SQLite temporaire (migrations réelles), sans aucun mock. */

let dir: string;
let db: typeof import("@/lib/db");
let settingsRoute: typeof import("./settings/route");
let runsRoute: typeof import("./runs/route");
let runRoute: typeof import("./runs/[runId]/route");
let cancelRoute: typeof import("./runs/[runId]/cancel/route");
let siteId: string;

const USER = "utilisateur-test-unique";
const PASS = "mot-de-passe-test-unique";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-auditroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  settingsRoute = await import("./settings/route");
  runsRoute = await import("./runs/route");
  runRoute = await import("./runs/[runId]/route");
  cancelRoute = await import("./runs/[runId]/cancel/route");
  siteId = (await db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const url = (path: string) => `http://localhost/api/seo/${siteId}/audit/${path}`;
const ctx = (runId?: string) => ({ params: Promise.resolve({ siteId, ...(runId ? { runId } : {}) }) }) as never;

describe("routes d'audit (intégration)", () => {
  it("réglages avec identifiants, audit, doublon, liste, détail, annulation, double annulation", async () => {
    // PATCH : la base contient du texte chiffré, la réponse n'en contient aucun.
    const patch = await settingsRoute.PATCH(
      new Request(url("settings"), { method: "PATCH", body: JSON.stringify({ hour: 5, credentials: { utilisateur: USER, motDePasse: PASS } }) }),
      ctx(),
    );
    expect(patch.status).toBe(200);
    const patchText = await patch.text();
    expect(JSON.parse(patchText).settings).toMatchObject({ hour: 5, hasCredentials: true });
    const row = await db.prisma.siteAuditSettings.findUniqueOrThrow({ where: { siteId } });
    const chiffre = row.httpCredentials as string;
    expect(chiffre).toBeTruthy();
    expect(chiffre).not.toContain(PASS);
    for (const secret of [USER, PASS, chiffre]) expect(patchText).not.toContain(secret);

    const get = await settingsRoute.GET(new Request(url("settings")), ctx());
    const getText = await get.text();
    expect(JSON.parse(getText).settings.hasCredentials).toBe(true);
    expect(getText).not.toContain(PASS);

    // POST : audit mis en file (201), le second est refusé (409).
    const first = await runsRoute.POST(new Request(url("runs"), { method: "POST" }), ctx());
    expect(first.status).toBe(201);
    const run = (await first.json()).run as { id: string; status: string; trigger: string };
    expect(run).toMatchObject({ status: "QUEUED", trigger: "MANUAL" });
    const second = await runsRoute.POST(new Request(url("runs"), { method: "POST", body: "{}" }), ctx());
    expect(second.status).toBe(409);
    const refus = await second.json();
    expect(refus.error).toContain("déjà en cours");
    expect(refus.code).toBe("AUDIT_ALREADY_RUNNING");

    // GET liste et détail : aucun identifiant, même dans les réglages du détail.
    const list = await runsRoute.GET(new Request(url("runs")), ctx());
    expect((await list.json()).runs.map((r: { id: string }) => r.id)).toEqual([run.id]);
    const detail = await runRoute.GET(new Request(url(`runs/${run.id}`)), ctx(run.id));
    const detailText = await detail.text();
    expect(JSON.parse(detailText).run).toMatchObject({ id: run.id, settings: { hasCredentials: true, hour: 5 } });
    expect(detailText).not.toContain(PASS);
    expect(detailText).not.toContain(USER);
    expect(detailText).not.toContain(chiffre);
    expect((await runRoute.GET(new Request(url("runs/inconnu")), ctx("inconnu"))).status).toBe(404);

    // Annulation, puis seconde annulation = 409.
    const cancel = await cancelRoute.POST(new Request(url(`runs/${run.id}/cancel`), { method: "POST" }), ctx(run.id));
    expect(cancel.status).toBe(200);
    expect((await cancel.json()).run).toMatchObject({ id: run.id, status: "CANCELED" });
    const again = await cancelRoute.POST(new Request(url(`runs/${run.id}/cancel`), { method: "POST" }), ctx(run.id));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("Cet audit est déjà terminé.");
  });
});

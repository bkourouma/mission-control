import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { JournalListDto } from "@/components/seo/autopilote/journal/types";

/**
 * GET /api/seo/autopilote/evenements contre une VRAIE base SQLite temporaire (migrations réelles) :
 * le gestionnaire exporté est appelé directement, comme le fait Next.
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let journal: typeof import("@/lib/seo/autopilote/journal");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilote-journal-"));
  const url = toUrl(join(dir, "routes.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  journal = await import("@/lib/seo/autopilote/journal");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const BASE = "http://localhost/api/seo/autopilote/evenements";
const get = (query = "") => new NextRequest(`${BASE}${query ? `?${query}` : ""}`);
const list = async (query = "") => {
  const res = await route.GET(get(query));
  return { res, body: (await res.json()) as JournalListDto };
};
const messages = (b: JournalListDto) => b.items.map((i) => i.message);
const at = (jour: number, heure = 8) => new Date(`2026-10-${String(jour).padStart(2, "0")}T${String(heure).padStart(2, "0")}:00:00.000Z`);

let alpha: string;
let beta: string;
let charlie: string;

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
  alpha = (await db.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await db.prisma.site.create({ data: { name: "Bêta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  charlie = (await db.prisma.site.create({ data: { name: "Charlie", domain: "charlie.test", scopeValue: "charlie.test", archivedAt: at(5) } })).id;

  await journal.recordEvent({ siteId: alpha, type: "AUTO_APPROVED", message: "A1", severity: "INFO" }, at(1));
  await journal.recordEvent({ siteId: alpha, type: "MERGED", message: "A2", severity: "INFO", prUrl: "https://github.com/o/r/pull/2", costUsd: 0.5, actor: "USER" }, at(2));
  await journal.recordEvent({ siteId: alpha, type: "DEPLOY_FAILED", message: "A3", severity: "CRITICAL", detail: { code: 1 } }, at(3));
  await journal.recordEvent({ siteId: beta, type: "MERGE_BLOCKED", message: "B1", severity: "WARNING", rule: "CAP_OPEN_PRS", costUsd: 0.25 }, at(4));
  await journal.recordEvent({ siteId: beta, type: "MERGED", message: "B2", severity: "INFO" }, at(6));
  await journal.recordEvent({ siteId: charlie, type: "ATTENTION_RAISED", message: "C1", severity: "WARNING" }, at(7));
  await journal.recordEvent({ type: "BUDGET_REACHED", message: "G1", severity: "WARNING", actor: "SYSTEM" }, at(8));
});

describe("GET /evenements", () => {
  it("sans filtre : tout, du plus récent au plus ancien, no-store, forme de la réponse", async () => {
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(body).sort()).toEqual(["items", "monthCostUsd", "nextBefore", "sites", "total"]);
    expect(body.total).toBe(7);
    expect(messages(body)).toEqual(["G1", "C1", "B2", "B1", "A3", "A2", "A1"]);
    expect(body.nextBefore).toBeNull();
  });

  it("sites : non archivés seulement, triés par nom ; nom du site archivé joint aux événements", async () => {
    const { body } = await list();
    expect(body.sites).toEqual([
      { id: alpha, name: "Alpha", domain: "alpha.test" },
      { id: beta, name: "Bêta", domain: "beta.test" },
    ]);
    expect(body.items.find((i) => i.message === "C1")).toMatchObject({ siteId: charlie, siteName: "Charlie" });
    expect(body.items.find((i) => i.message === "G1")).toMatchObject({ siteId: null, siteName: null });
  });

  it("aucun champ inattendu dans un événement", async () => {
    const { body } = await list();
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(
        ["actor", "costUsd", "createdAt", "detail", "id", "message", "prUrl", "recommendationId", "rule", "severity", "siteId", "siteName", "type"].sort(),
      );
    }
    const a2 = body.items.find((i) => i.message === "A2")!;
    expect(a2).toMatchObject({ actor: "USER", type: "MERGED", prUrl: "https://github.com/o/r/pull/2", costUsd: 0.5, createdAt: at(2).toISOString() });
    expect(body.items.find((i) => i.message === "B1")?.rule).toBe("CAP_OPEN_PRS");
    expect(body.items.find((i) => i.message === "A3")?.detail).toBe('{"code":1}');
  });

  it("filtre par site", async () => {
    const { body } = await list(`site=${alpha}`);
    expect(messages(body)).toEqual(["A3", "A2", "A1"]);
    expect(body.total).toBe(3);
  });

  it("filtre par type (liste) et par gravité", async () => {
    expect(messages((await list("type=MERGED")).body)).toEqual(["B2", "A2"]);
    expect(messages((await list("type=MERGED,DEPLOY_FAILED")).body)).toEqual(["B2", "A3", "A2"]);
    expect(messages((await list("gravite=WARNING")).body)).toEqual(["G1", "C1", "B1"]);
    expect(messages((await list("gravite=CRITICAL,WARNING")).body)).toEqual(["G1", "C1", "B1", "A3"]);
  });

  it("filtres combinés : site + type + gravité + période", async () => {
    expect(messages((await list(`site=${alpha}&type=MERGED&gravite=INFO`)).body)).toEqual(["A2"]);
    expect(messages((await list(`site=${alpha}&du=2026-10-02&au=2026-10-02`)).body)).toEqual(["A2"]);
    expect((await list(`site=${beta}&gravite=CRITICAL`)).body.total).toBe(0);
  });

  it("période : bornes inclusives, jour entier", async () => {
    expect(messages((await list("du=2026-10-03&au=2026-10-04")).body)).toEqual(["B1", "A3"]);
    expect(messages((await list("du=2026-10-07")).body)).toEqual(["G1", "C1"]);
    expect(messages((await list("au=2026-10-02")).body)).toEqual(["A2", "A1"]);
  });

  it("pagination par curseur : pages disjointes, complètes, total stable", async () => {
    const p1 = (await list("limit=3")).body;
    expect(messages(p1)).toEqual(["G1", "C1", "B2"]);
    expect(p1.total).toBe(7);
    expect(p1.nextBefore).toEqual(expect.any(String));
    const p2 = (await list(`limit=3&before=${encodeURIComponent(p1.nextBefore!)}`)).body;
    expect(messages(p2)).toEqual(["B1", "A3", "A2"]);
    expect(p2.total).toBe(7);
    const p3 = (await list(`limit=3&before=${encodeURIComponent(p2.nextBefore!)}`)).body;
    expect(messages(p3)).toEqual(["A1"]);
    expect(p3.nextBefore).toBeNull();
  });

  it("pagination : plusieurs événements à la même date ne sont ni perdus ni répétés", async () => {
    await db.prisma.autopilotEvent.deleteMany();
    const same = at(10);
    for (let i = 1; i <= 5; i++) await journal.recordEvent({ siteId: alpha, type: "PASS_TRIGGERED", message: `M${i}` }, same);
    const vus: string[] = [];
    let curseur: string | null = null;
    for (let page = 0; page < 5; page++) {
      const { body }: { body: JournalListDto } = await list(`limit=2${curseur ? `&before=${encodeURIComponent(curseur)}` : ""}`);
      vus.push(...messages(body));
      curseur = body.nextBefore;
      if (!curseur) break;
    }
    expect([...vus].sort()).toEqual(["M1", "M2", "M3", "M4", "M5"]);
  });

  it("curseur formé d'une simple date : événements strictement antérieurs", async () => {
    expect(messages((await list(`before=${at(3).toISOString()}`)).body)).toEqual(["A2", "A1"]);
  });

  it("limit borné à 200 et à 1 minimum", async () => {
    expect((await list("limit=0")).body.items).toHaveLength(1);
    expect((await list("limit=100000")).body.items).toHaveLength(7);
  });

  it("coût du mois : tous sites, ou du site filtré", async () => {
    await db.prisma.autopilotEvent.create({ data: { type: "MERGED", message: "ancien", costUsd: 100, createdAt: new Date("2020-01-01T00:00:00.000Z"), siteId: alpha } });
    // Les événements du décor peuvent ou non tomber dans le mois courant : on mesure la différence.
    const avant = (await list()).body.monthCostUsd;
    const avantAlpha = (await list(`site=${alpha}`)).body.monthCostUsd;
    const now = new Date();
    await journal.recordEvent({ siteId: alpha, type: "VERIFY_OK", message: "ce mois", costUsd: 1.5 }, now);
    await journal.recordEvent({ siteId: beta, type: "VERIFY_OK", message: "ce mois bêta", costUsd: 2 }, now);
    expect((await list()).body.monthCostUsd).toBeCloseTo(avant + 1.5 + 2, 5);
    expect((await list(`site=${alpha}`)).body.monthCostUsd).toBeCloseTo(avantAlpha + 1.5, 5);
  });

  it("re-masque un secret présent en base et refuse une adresse non http(s)", async () => {
    await db.prisma.autopilotEvent.create({
      data: { type: "MERGED", message: "Échec : MOT DE PASSE=hunter2xyz", detail: '{"mot de passe":"x","note":"MOT DE PASSE: hunter2xyz"}', prUrl: "javascript:alert(1)", createdAt: at(20), siteId: alpha },
    });
    const item = (await list("du=2026-10-20")).body.items[0]!;
    expect(item.message).not.toContain("hunter2xyz");
    expect(item.detail).not.toContain("hunter2xyz");
    expect(item.prUrl).toBeNull();
  });

  it("valeurs invalides : 400 avec message en français", async () => {
    for (const q of ["type=NOPE", "gravite=GRAVE", "du=2026-13-01", "au=demain", "du=2026-10-10&au=2026-10-01", "limit=abc", "before=hier", "site=a,b"]) {
      const { res, body } = await list(q);
      expect(res.status, q).toBe(400);
      expect((body as unknown as { error: string }).error, q).toMatch(/[«»]|doit|n'/);
      expect(Object.keys(body), q).toEqual(["error"]);
    }
  });
});

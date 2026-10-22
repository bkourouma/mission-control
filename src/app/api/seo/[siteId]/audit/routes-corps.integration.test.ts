import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/**
 * Corps de requête BORNÉS EN FLUX sur les 4 routes qui lisent un corps JSON : réglages (PATCH), contrôle (PATCH),
 * mesure de vitesse (POST) et création de contrôle personnalisé (POST, lecture commune readBoundedJson). Base SQLite réelle ;
 * le lancement des mesures PageSpeed est simulé (jamais d'appel réseau).
 */

const requestSpeedMeasure = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/speed/measure", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/seo/speed/measure")>()), requestSpeedMeasure }));

let t: TestDb;
let siteId: string;
type Handler = (req: Request, ctx: never) => Promise<Response>;
let settingsPatch: Handler;
let checkPatch: Handler;
let speedPost: Handler;
let customPost: Handler;

const CHECK_ID = AUDIT_CHECKS.find((c) => !c.informational)!.id;
const MAX = 64_000;
const CHUNK = 8_000;

beforeAll(async () => {
  t = await openTestDb("mc-audit-corps-");
  settingsPatch = (await import("./settings/route")).PATCH as never;
  checkPatch = (await import("./checks/[checkId]/route")).PATCH as never;
  speedPost = (await import("./speed/mesure/route")).POST as never;
  customPost = (await import("./custom-checks/route")).POST as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  requestSpeedMeasure.mockReset();
  requestSpeedMeasure.mockResolvedValue({ status: "started", planned: 2, alreadyMeasured: 0, forceLimit: { used: 0, max: 10, resetsOnRestart: true } });
});

type Route = { max: number; name: string; method: string; handler: () => Handler; params: () => Promise<Record<string, string>>; ok: unknown; okStatus: number };
const routes: Route[] = [
  { max: 2 * 1024 * 1024, name: "settings PATCH", method: "PATCH", handler: () => settingsPatch, params: async () => ({ siteId }), ok: { hour: 5 }, okStatus: 200 },
  { max: MAX, name: "checks/[checkId] PATCH", method: "PATCH", handler: () => checkPatch, params: async () => ({ siteId, checkId: CHECK_ID }), ok: { enabled: false }, okStatus: 200 },
  { max: MAX, name: "custom-checks POST (lecture commune readBoundedJson)", method: "POST", handler: () => customPost, params: async () => ({ siteId }), ok: { name: "Pages lentes", severity: "WARNING", report: "performance", filter: { combinator: "and", children: [{ field: "responseMs", op: "gt", value: 1000 }] } }, okStatus: 201 },
  { max: MAX, name: "speed/mesure POST", method: "POST", handler: () => speedPost, params: async () => ({ siteId }), ok: { force: false }, okStatus: 202 },
];

const URL_ = "http://localhost/api/seo/x/audit/x";

/** Flux de `count` morceaux de CHUNK octets ; `stats` dit combien ont été lus et si le flux a été annulé. */
function bigStream(count: number) {
  const stats = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (stats.pulled >= count) {
        controller.close();
        return;
      }
      stats.pulled++;
      controller.enqueue(new Uint8Array(CHUNK).fill(0x20)); // des espaces : jamais un JSON complet
    },
    cancel() {
      stats.cancelled = true;
    },
  });
  return { stream, stats };
}

const call = async (r: Route, init: { body?: BodyInit | null; headers?: Record<string, string> }) => {
  const req = new Request(URL_, { method: r.method, body: init.body, headers: init.headers, duplex: "half" } as RequestInit);
  return r.handler()(req, { params: r.params() } as never);
};

describe.each(routes)("$name : corps borné en flux", (r) => {
  it("corps normal : accepté", async () => {
    const res = await call(r, { body: JSON.stringify(r.ok) });
    expect(res.status).toBe(r.okStatus);
  });

  it("corps trop gros SANS content-length : 400 en français, flux annulé avant d'être lu en entier", async () => {
    const total = Math.ceil(r.max / CHUNK) * 2; // le double du plafond annoncé par le flux
    const { stream, stats } = bigStream(total);
    const res = await call(r, { body: stream });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/trop volumineux/);
    expect(stats.cancelled).toBe(true);
    expect(stats.pulled).toBeLessThan(Math.ceil(r.max / CHUNK) + 4);
    expect(stats.pulled).toBeLessThan(total);
  });

  it("content-length trompeur (petit) mais flux gros : 400, flux annulé", async () => {
    const { stream, stats } = bigStream(Math.ceil(r.max / CHUNK) * 2);
    const res = await call(r, { body: stream, headers: { "content-length": "20" } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/trop volumineux/);
    expect(stats.cancelled).toBe(true);
    expect(stats.pulled).toBeLessThan(Math.ceil(r.max / CHUNK) * 2);
  });

  it("content-length honnête mais trop grand : 400 sans lire le flux", async () => {
    const { stream, stats } = bigStream(100);
    const res = await call(r, { body: stream, headers: { "content-length": String(r.max + 1) } });
    expect(res.status).toBe(400);
    expect(stats.pulled).toBeLessThan(4);
  });

  it("JSON invalide : 400", async () => {
    const res = await call(r, { body: "{pas du json" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Corps de requête JSON invalide.");
  });

  it("corps de taille limite (exactement le plafond) : accepté par la lecture, jugé ensuite par la validation", async () => {
    const pad = " ".repeat(r.max - JSON.stringify(r.ok).length);
    const res = await call(r, { body: JSON.stringify(r.ok) + pad });
    expect(res.status).toBe(r.okStatus);
  });
});

describe("réglages : liste d'adresses volumineuse", () => {
  it("PATCH avec 5 000 adresses (bien au-delà de 64 000 octets) : accepté et enregistré", async () => {
    const urlList = Array.from({ length: 5000 }, (_, i) => `https://exemple.com/pages/une-adresse-assez-longue-numero-${i}`);
    const body = JSON.stringify({ sourceUrlList: true, urlList });
    expect(body.length).toBeGreaterThan(MAX);
    const res = await call(routes[0], { body });
    expect(res.status).toBe(200);
    const saved = ((await res.json()) as { settings: { urlList: string[] } }).settings;
    expect(saved.urlList).toHaveLength(5000);
  });
});

describe("corps vide", () => {
  it("settings et checks : 400 JSON invalide (comme avant)", async () => {
    for (const r of routes.slice(0, 3).filter((r) => !r.name.startsWith("speed"))) {
      const res = await call(r, { body: null });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("Corps de requête JSON invalide.");
    }
  });

  it("speed/mesure : un corps vide signifie toute la série (202)", async () => {
    const res = await call(routes.find((r) => r.name.startsWith("speed"))!, { body: null });
    expect(res.status).toBe(202);
    expect(requestSpeedMeasure).toHaveBeenCalledWith(siteId, {});
  });
});

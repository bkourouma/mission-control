import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpeedDevice } from "../audit/types-speed";
import type { PagespeedClient, PagespeedResult, PsiTransport } from "./types";

const mockRun = vi.hoisted(() => vi.fn());
vi.mock("./pagespeed-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("./pagespeed-client")>()), runPagespeed: mockRun }));

/** Séries de mesures PageSpeed contre une VRAIE base SQLite temporaire ; client simulé, jamais d'appel réseau. */

let dir: string;
let db: typeof import("@/lib/db");
let measure: typeof import("./measure");
let speedRun: typeof import("../audit/speed-run");
let pagespeed: typeof import("./pagespeed-client");

const KEY = "AIzaSyCLE-SECRETE-9876543210";
const NOW = new Date("2026-10-21T09:00:00Z");
const TODAY = "2026-10-21";
const A = "https://exemple.test/";
const B = "https://exemple.test/tarifs";

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8"));
const GOOD = (): PagespeedResult => ({ ok: true, body: fixture("psi-mobile-crux-url.json") });

/** Client simulé : réponses données par `handler`, appels enregistrés. */
function fake(handler: (url: string, device: SpeedDevice, n: number) => PagespeedResult | Promise<PagespeedResult> = GOOD) {
  const calls: Array<[string, SpeedDevice]> = [];
  const client: PagespeedClient = {
    async run(url, device) {
      calls.push([url, device]);
      return handler(url, device, calls.length);
    },
  };
  return { client, calls };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speed-measure-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  measure = await import("./measure");
  speedRun = await import("../audit/speed-run");
  pagespeed = await import("./pagespeed-client");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteId: string;
let errorSpy: ReturnType<typeof vi.spyOn>;
const envBefore = process.env.PAGESPEED_API_KEY;

beforeEach(async () => {
  process.env.PAGESPEED_API_KEY = KEY;
  measure.__resetForceCounters();
  await db.prisma.pageSpeedMeasure.deleteMany();
  await db.prisma.site.deleteMany();
  const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.test", scopeValue: "exemple.test", country: "ci", language: "fr" } });
  siteId = site.id;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (envBefore === undefined) delete process.env.PAGESPEED_API_KEY;
  else process.env.PAGESPEED_API_KEY = envBefore;
});

const rows = () => db.prisma.pageSpeedMeasure.findMany({ where: { siteId }, orderBy: [{ url: "asc" }, { device: "asc" }] });
const now = () => NOW;

describe("runSpeedSeries : écriture", () => {
  it("une ligne par page x appareil (mobile puis ordinateur), auditId renseigné, date du jour UTC", async () => {
    const audit = await db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL" } as never });
    const { client, calls } = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, B], client, now, auditId: audit.id });
    expect(summary).toMatchObject({ planned: 4, measured: 4, skipped: 0, failed: 0, stoppedBy: null, message: null });
    expect(calls).toEqual([[A, "MOBILE"], [A, "DESKTOP"], [B, "MOBILE"], [B, "DESKTOP"]]);
    const all = await rows();
    expect(all).toHaveLength(4);
    expect(all.every((r) => r.date === TODAY && r.auditId === audit.id && r.error === null)).toBe(true);
    expect(all[0]).toMatchObject({ cruxScope: "URL", labScore: 47 });
  });

  it("sans auditId : null ; seconde passe le même jour : rien n'est appelé", async () => {
    const first = fake();
    await measure.runSpeedSeries(siteId, { urls: [A], client: first.client, now });
    expect((await rows()).every((r) => r.auditId === null)).toBe(true);
    const second = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client: second.client, now });
    expect(second.calls).toHaveLength(0);
    expect(summary).toMatchObject({ planned: 2, measured: 0, skipped: 2 });
    expect(await rows()).toHaveLength(2);
  });

  it("le lendemain, une nouvelle mesure est faite", async () => {
    await measure.runSpeedSeries(siteId, { urls: [A], client: fake().client, now });
    const next = fake();
    await measure.runSpeedSeries(siteId, { urls: [A], client: next.client, now: () => new Date("2026-10-22T00:00:01Z") });
    expect(next.calls).toHaveLength(2);
    expect(await rows()).toHaveLength(4);
  });

  it("sans urls, les pages viennent de chooseSpeedPages (accueil)", async () => {
    const { client, calls } = fake();
    await measure.runSpeedSeries(siteId, { client, now });
    expect(calls.map((c) => c[0])).toEqual([A, A]);
  });

  it("filtre les adresses invalides, hors domaine et en double", async () => {
    const { client, calls } = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, "https://exemple.test/#x", "https://autre.org/", "pas une url"], client, now });
    expect(summary.planned).toBe(2);
    expect(calls).toHaveLength(2);
  });

  it("l'échec d'une page n'arrête pas les autres : ligne avec error", async () => {
    const { client } = fake((url) => (url === A ? { ok: false, reason: "failed", message: "PageSpeed est momentanément indisponible (code 503)" } : GOOD()));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, B], client, now });
    expect(summary).toMatchObject({ planned: 4, measured: 2, failed: 2, stoppedBy: null });
    const all = await rows();
    expect(all.filter((r) => r.error)).toHaveLength(2);
    expect(all.find((r) => r.url === A)).toMatchObject({ error: "PageSpeed est momentanément indisponible (code 503)", labScore: null, recommendations: "[]" });
    expect(all.find((r) => r.url === B)?.error).toBeNull();
  });

  it("erreur Lighthouse : enregistrée avec error, comptée en échec", async () => {
    const { client } = fake(() => ({ ok: true, body: fixture("psi-lighthouse-error.json") }));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now });
    expect(summary).toMatchObject({ measured: 0, failed: 2 });
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(all.every((r) => typeof r.error === "string" && r.error.length > 0)).toBe(true);
  });

  it("une exception du client compte en échec et la série continue", async () => {
    let n = 0;
    const client: PagespeedClient = {
      async run() {
        n++;
        if (n === 1) throw new Error(`boum https://x/?key=${KEY}`);
        return GOOD();
      },
    };
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now });
    expect(summary).toMatchObject({ measured: 1, failed: 1 });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
  });
});

describe("runSpeedSeries : lignes du jour en erreur", () => {
  it("une ligne du jour en erreur est retentée et remplacée ; une ligne sans erreur reste sautée", async () => {
    const failing = fake((_u, device) => (device === "MOBILE" ? { ok: false, reason: "failed", message: "PageSpeed est momentanément indisponible (code 500)" } : GOOD()));
    const first = await measure.runSpeedSeries(siteId, { urls: [A], client: failing.client, now });
    expect(first).toMatchObject({ measured: 1, failed: 1 });
    const before = await rows();
    const mobileId = before.find((r) => r.device === "MOBILE")!.id;
    const desktopFetched = before.find((r) => r.device === "DESKTOP")!.fetchedAt;

    const retry = fake();
    const second = await measure.runSpeedSeries(siteId, { urls: [A], client: retry.client, now: () => new Date("2026-10-21T10:00:00Z") });
    expect(retry.calls).toEqual([[A, "MOBILE"]]);
    expect(second).toMatchObject({ measured: 1, skipped: 1, failed: 0 });
    const after = await rows();
    expect(after).toHaveLength(2);
    const mobile = after.find((r) => r.device === "MOBILE")!;
    expect(mobile.id).toBe(mobileId);
    expect(mobile.error).toBeNull();
    expect(mobile.labScore).not.toBeNull();
    expect(after.find((r) => r.device === "DESKTOP")!.fetchedAt).toEqual(desktopFetched);
  });
});

describe("runSpeedSeries : arrêts", () => {
  it("quota : arrêt immédiat, rien d'écrit pour le couple en cause ni pour le reste", async () => {
    const { client, calls } = fake((_u, _d, n) => (n === 3 ? { ok: false, reason: "quota", message: "Le quota PageSpeed est atteint." } : GOOD()));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, B, "https://exemple.test/contact"], client, now });
    expect(calls).toHaveLength(3);
    expect(summary).toMatchObject({ planned: 6, measured: 2, stoppedBy: "quota", message: "Le quota PageSpeed est atteint." });
    expect(await rows()).toHaveLength(2);
  });

  it("délai global : arrêt propre", async () => {
    let t = NOW.getTime();
    const { client, calls } = fake(() => {
      t += 2000;
      return GOOD();
    });
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, B], client, now: () => new Date(t), deadlineMs: 1000 });
    expect(calls).toHaveLength(1);
    expect(summary).toMatchObject({ measured: 1, stoppedBy: "deadline" });
    expect(summary.message).toMatch(/délai/i);
    expect(await rows()).toHaveLength(1);
  });

  it("site inconnu ou archivé : ne fait rien", async () => {
    const { client, calls } = fake();
    expect(await measure.runSpeedSeries("inconnu", { urls: [A], client, now })).toEqual({ planned: 0, measured: 0, skipped: 0, failed: 0, stoppedBy: null, message: null });
    await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: NOW } });
    expect((await measure.runSpeedSeries(siteId, { urls: [A], client, now })).planned).toBe(0);
    expect(calls).toHaveLength(0);
    expect(await rows()).toHaveLength(0);
  });

  it("série déjà en cours : résumé immédiat, sans lever", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = fake(async () => {
      await gate;
      return GOOD();
    });
    const first = measure.runSpeedSeries(siteId, { urls: [A], client: slow.client, now });
    expect(measure.isSpeedSeriesRunning(siteId)).toBe(true);
    const other = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client: other.client, now });
    expect(summary).toMatchObject({ planned: 0, message: "Une mesure de vitesse est déjà en cours pour ce site." });
    expect(other.calls).toHaveLength(0);
    release();
    await first;
    expect(measure.isSpeedSeriesRunning(siteId)).toBe(false);
  });
});

describe("runSpeedSeries : force et course", () => {
  it("force remplace la ligne du jour réussie par une nouvelle mesure réussie, sans effacer l'auditId", async () => {
    const audit = await db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL" } as never });
    await measure.runSpeedSeries(siteId, { urls: [A], client: fake().client, now, auditId: audit.id });
    const before = await rows();
    const { client, calls } = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now, force: true });
    expect(calls).toHaveLength(2);
    expect(summary).toMatchObject({ measured: 2, failed: 0 });
    const after = await rows();
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
    expect(after.every((r) => r.auditId === audit.id && r.error === null)).toBe(true);
  });

  it("une mesure forcée en échec ne remplace jamais une ligne du jour sans erreur", async () => {
    await measure.runSpeedSeries(siteId, { urls: [A], client: fake().client, now });
    const before = await rows();
    const { client, calls } = fake(() => ({ ok: false, reason: "failed", message: "PageSpeed est momentanément indisponible (code 500)" }));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now, force: true });
    expect(calls).toHaveLength(2);
    expect(summary.failed).toBe(2);
    expect(summary.measured).toBe(0);
    expect(summary.message).toMatch(/mesure forcée a échoué/);
    const after = await rows();
    expect(after).toEqual(before);
    expect(after.every((r) => r.error === null && r.labScore !== null)).toBe(true);
  });

  it("une mesure forcée en échec écrit sa ligne d'erreur s'il n'y avait pas de ligne sans erreur", async () => {
    const { client } = fake(() => ({ ok: false, reason: "failed", message: "PageSpeed est momentanément indisponible (code 500)" }));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now, force: true });
    expect(summary.failed).toBe(2);
    expect((await rows()).every((r) => r.error !== null)).toBe(true);
  });

  it("course avec un autre processus (P2002) : ignorée, comptée comme sautée", async () => {
    const { client } = fake(async (url, device) => {
      // L'autre processus écrit la même ligne pendant la mesure.
      await db.prisma.pageSpeedMeasure.create({ data: { siteId, url, device, date: TODAY } });
      return GOOD();
    });
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client, now });
    expect(summary).toMatchObject({ measured: 0, skipped: 2, failed: 0 });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(2);
  });

  it("erreur d'écriture : consignée sans secret, comptée en échec, sans lever", async () => {
    vi.spyOn(db.prisma.pageSpeedMeasure, "create").mockRejectedValue(new Error(`disque plein key=${KEY}`));
    const summary = await measure.runSpeedSeries(siteId, { urls: [A], client: fake().client, now });
    expect(summary.failed).toBe(2);
    expect(errorSpy).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
  });
});

describe("secrets", () => {
  it("la clé n'apparaît ni dans les lignes, ni dans les messages, ni dans la console", async () => {
    const transport: PsiTransport = async (req) => {
      expect(req.apiKey).toBe(KEY); // le transport la reçoit, rien d'autre
      if (req.pageUrl === B) return { status: 500, body: { error: { message: `Erreur sur /?key=${KEY}` } }, retryAfterMs: null };
      return { status: 200, body: fixture("psi-mobile-crux-url.json"), retryAfterMs: null };
    };
    const client = pagespeed.createPagespeedClient({ transport, sleep: async () => undefined, maxRetries: 0 });
    const summary = await measure.runSpeedSeries(siteId, { urls: [A, B], client, now });
    expect(summary.failed).toBe(2);
    const dump = JSON.stringify([await rows(), summary, errorSpy.mock.calls]);
    expect(dump).not.toContain(KEY);
    expect(dump).not.toMatch(/key=AIza/);
  });
});

describe("runSpeedMeasures", () => {
  it("ne lève jamais : base en échec", async () => {
    vi.spyOn(db.prisma.site, "findUnique").mockRejectedValue(new Error("base indisponible"));
    await expect(speedRun.runSpeedMeasures(siteId, { auditId: "a" })).resolves.toBeUndefined();
  });

  it("ne lève jamais : client en échec (transport qui lève)", async () => {
    mockRun.mockRejectedValue(new Error(`réseau key=${KEY}`));
    await expect(speedRun.runSpeedMeasures(siteId)).resolves.toBeUndefined();
    expect(mockRun).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
  });
});

describe("requestSpeedMeasure", () => {
  const stub = () => vi.fn(async () => ({ planned: 0, measured: 0, skipped: 0, failed: 0, stoppedBy: null, message: null }));

  it("site inconnu 404, archivé 400, URL invalide ou hors domaine 400", async () => {
    expect(await measure.requestSpeedMeasure("inconnu", {}, { runSeries: stub() })).toEqual({ status: "refused", code: 404, message: "Site introuvable." });
    expect(await measure.requestSpeedMeasure(siteId, { url: "pas une url" }, { runSeries: stub() })).toMatchObject({ status: "refused", code: 400 });
    expect(await measure.requestSpeedMeasure(siteId, { url: "https://exemple.test.evil.org/" }, { runSeries: stub() })).toMatchObject({ status: "refused", code: 400 });
    await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: NOW } });
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries: stub() })).toMatchObject({ status: "refused", code: 400 });
  });

  it("lance la série en tâche de fond : toute la série ou une page", async () => {
    const runSeries = stub();
    const all = await measure.requestSpeedMeasure(siteId, {}, { runSeries });
    expect(all).toMatchObject({ status: "started", planned: 2, alreadyMeasured: 0, forceLimit: { used: 0, max: 10, resetsOnRestart: true } });
    const one = await measure.requestSpeedMeasure(siteId, { url: "https://www.exemple.test/tarifs#a" }, { runSeries });
    expect(one).toMatchObject({ status: "started", planned: 2 });
    expect(runSeries).toHaveBeenCalledTimes(2);
    expect(runSeries.mock.calls[1]).toEqual([siteId, expect.objectContaining({ urls: ["https://www.exemple.test/tarifs"], force: false })]);
  });

  it("alreadyMeasured : planned ne compte que les couples à mesurer ; tout mesuré sans force : rien à lancer", async () => {
    await measure.runSpeedSeries(siteId, { urls: [A], client: fake().client, now });
    const runSeries = stub();
    const none = await measure.requestSpeedMeasure(siteId, { url: A }, { runSeries, now });
    expect(none).toMatchObject({ status: "nothing", planned: 0, alreadyMeasured: 2, message: "Toutes les pages ont déjà été mesurées aujourd'hui." });
    expect(runSeries).not.toHaveBeenCalled();
    // Une ligne en erreur redevient à mesurer.
    await db.prisma.pageSpeedMeasure.updateMany({ where: { siteId, device: "DESKTOP" }, data: { error: "Échec" } });
    expect(await measure.requestSpeedMeasure(siteId, { url: A }, { runSeries, now })).toMatchObject({ status: "started", planned: 1, alreadyMeasured: 1 });
    // Avec force : tout est à mesurer, rien n'est « déjà mesuré ».
    expect(await measure.requestSpeedMeasure(siteId, { url: A, force: true }, { runSeries, now })).toMatchObject({ status: "started", planned: 2, alreadyMeasured: 0 });
    expect(measure.getForceUsage(siteId, NOW).used).toBe(2);
  });

  it("série déjà en cours : 409", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = fake(async () => {
      await gate;
      return GOOD();
    });
    const running = measure.runSpeedSeries(siteId, { urls: [A], client: slow.client, now });
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries: stub() })).toEqual({ status: "refused", code: 409, message: "Une mesure de vitesse est déjà en cours pour ce site." });
    release();
    await running;
  });

  it("limite de 10 mesures forcées par jour et par site : refus 429, compteur remis à zéro le lendemain", async () => {
    const runSeries = stub();
    for (let i = 0; i < 5; i++) {
      expect(await measure.requestSpeedMeasure(siteId, { url: A, force: true }, { runSeries, now })).toMatchObject({ status: "started" });
    }
    expect(measure.getForceUsage(siteId, NOW)).toEqual({ used: 10, max: 10, resetsOnRestart: true });
    expect(await measure.requestSpeedMeasure(siteId, { url: A, force: true }, { runSeries, now })).toEqual({
      status: "refused",
      code: 429,
      message: "La limite de 10 mesures forcées par jour pour ce site est atteinte.",
    });
    // sans force : jamais compté
    expect(await measure.requestSpeedMeasure(siteId, { url: A }, { runSeries, now })).toMatchObject({ status: "started" });
    expect(runSeries).toHaveBeenCalledTimes(6);
    const tomorrow = () => new Date("2026-10-22T00:00:00Z");
    expect(measure.getForceUsage(siteId, tomorrow())).toMatchObject({ used: 0 });
    expect(await measure.requestSpeedMeasure(siteId, { url: A, force: true }, { runSeries, now: tomorrow })).toMatchObject({ status: "started" });
  });

  it("une série en tâche de fond qui échoue est consignée sans secret", async () => {
    const runSeries = vi.fn(async () => {
      throw new Error(`oups key=${KEY}`);
    });
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries })).toMatchObject({ status: "started" });
    await new Promise((r) => setTimeout(r, 10));
    expect(errorSpy).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
  });
});

describe("runSpeedSeries : site supprimé ou archivé en cours de série", () => {
  const pages = (n: number) => Array.from({ length: n }, (_, i) => `https://exemple.test/p${i}`);

  it("site intact : série complète, le site est relu toutes les 10 mesures (1 lecture initiale + 1 par tranche de 10)", async () => {
    const reads = vi.spyOn(db.prisma.site, "findUnique");
    const { client, calls } = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: pages(11), client, now });
    expect(summary).toMatchObject({ planned: 22, measured: 22, failed: 0, stoppedBy: null, message: null });
    expect(calls).toHaveLength(22);
    expect(reads).toHaveBeenCalledTimes(3); // initiale + avant la 11e et la 21e mesure
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("site introuvable à la relecture (supprimé) : arrêt avant la 11e mesure, mesures écrites conservées sans exception", async () => {
    const real = db.prisma.site.findUnique.bind(db.prisma.site);
    let reads = 0;
    vi.spyOn(db.prisma.site, "findUnique").mockImplementation(((args: never) => {
      reads++;
      return reads === 1 ? real(args) : Promise.resolve(null);
    }) as never);
    const { client, calls } = fake();
    const summary = await measure.runSpeedSeries(siteId, { urls: pages(6), client, now });
    expect(summary).toMatchObject({ stoppedBy: "site", measured: 10 });
    expect(calls).toHaveLength(10);
    expect(reads).toBe(2);
    expect(await rows()).toHaveLength(10);
  });

  it("site archivé en cours de série : arrêt à la relecture suivante, mesures déjà écrites conservées", async () => {
    const { client, calls } = fake(async (_u, _d, n) => {
      if (n === 4) await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: NOW } });
      return GOOD();
    });
    const summary = await measure.runSpeedSeries(siteId, { urls: pages(6), client, now });
    expect(summary).toMatchObject({ stoppedBy: "site", measured: 10, planned: 12 });
    expect(summary.message).toMatch(/supprimé ou archivé/);
    expect(calls).toHaveLength(10);
    expect(await rows()).toHaveLength(10);
    expect(measure.isSpeedSeriesRunning(siteId)).toBe(false);
  });

  it("site supprimé entre deux relectures (clé étrangère P2003) : arrêt sans exception, aucun appel de plus, une seule ligne de journal", async () => {
    const { client, calls } = fake(async (_u, _d, n) => {
      if (n === 3) await db.prisma.site.delete({ where: { id: siteId } });
      return GOOD();
    });
    const summary = await measure.runSpeedSeries(siteId, { urls: pages(6), client, now });
    expect(summary.stoppedBy).toBe("site");
    expect(summary.measured).toBe(2);
    expect(calls).toHaveLength(3); // aucun appel PageSpeed après la détection
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
    expect(measure.isSpeedSeriesRunning(siteId)).toBe(false);
  });
});

describe("requestSpeedMeasure : réévaluation du dernier audit", () => {
  const summary = (measured: number) => ({ planned: 2, measured, skipped: 0, failed: 2 - measured, stoppedBy: null, message: null });
  const audit = (extra: Record<string, unknown> = {}, site = siteId) =>
    db.prisma.siteAudit.create({ data: { siteId: site, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date("2026-10-10T00:00:00Z"), finishedAt: new Date("2026-10-10T00:05:00Z"), ...extra } });
  const requested = async (id: string) => (await db.prisma.siteAudit.findUniqueOrThrow({ where: { id } })).reevaluateRequestedAt;
  /** Attend la fin de la chaîne de fond (la série simulée et la demande). */
  const settle = () => new Promise((r) => setTimeout(r, 150));

  it("série réussie : seul le dernier audit SUCCESS non purgé du site est marqué", async () => {
    const other = (await db.prisma.site.create({ data: { name: "Autre", domain: "autre.test", scopeValue: "autre.test" } })).id;
    const old = await audit({ startedAt: new Date("2026-10-01T00:00:00Z") });
    const latest = await audit({ startedAt: new Date("2026-10-15T00:00:00Z") });
    const purged = await audit({ startedAt: new Date("2026-10-18T00:00:00Z"), detailsPurgedAt: NOW });
    const failed = await audit({ startedAt: new Date("2026-10-19T00:00:00Z"), status: "FAILED" });
    const foreign = await audit({ startedAt: new Date("2026-10-20T00:00:00Z") }, other);
    const runSeries = vi.fn(async () => summary(1));
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries, now })).toMatchObject({ status: "started" });
    await settle();
    expect(await requested(latest.id)).toEqual(NOW);
    for (const a of [old, purged, failed, foreign]) expect(await requested(a.id)).toBeNull();
  });

  it("série sans mesure réussie (tout en erreur, quota) : colonne restée nulle", async () => {
    const a = await audit();
    await measure.requestSpeedMeasure(siteId, {}, { runSeries: vi.fn(async () => summary(0)), now });
    await settle();
    expect(await requested(a.id)).toBeNull();
    await measure.requestSpeedMeasure(siteId, { force: true }, { runSeries: vi.fn(async () => ({ ...summary(0), stoppedBy: "quota" as const })), now });
    await settle();
    expect(await requested(a.id)).toBeNull();
  });

  it("aucun audit lisible : pas d'exception, rien de journalisé", async () => {
    await audit({ detailsPurgedAt: NOW });
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries: vi.fn(async () => summary(2)), now })).toMatchObject({ status: "started" });
    await settle();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(await db.prisma.siteAudit.count({ where: { siteId, reevaluateRequestedAt: { not: null } } })).toBe(0);
  });

  it("la réponse « started » n'attend ni la série ni la demande", async () => {
    const a = await audit();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const runSeries = vi.fn(async () => {
      await gate;
      return summary(1);
    });
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries, now })).toMatchObject({ status: "started" });
    expect(await requested(a.id)).toBeNull();
    release();
    await settle();
    expect(await requested(a.id)).toEqual(NOW);
  });

  it("une erreur de base pendant la demande est avalée : ni exception ni journal d'erreur", async () => {
    await audit();
    vi.spyOn(db.prisma.siteAudit, "findFirst").mockRejectedValue(new Error("base indisponible"));
    expect(await measure.requestSpeedMeasure(siteId, {}, { runSeries: vi.fn(async () => summary(1)), now })).toMatchObject({ status: "started" });
    await settle();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(measure.isSpeedSeriesRunning(siteId)).toBe(false);
  });
});

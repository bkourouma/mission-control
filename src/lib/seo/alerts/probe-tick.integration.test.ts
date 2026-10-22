import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "../audit/checks-logic-dbkit";
import { createGuardedFetcher, type GuardedFetcherOptions } from "../audit/fetch-guard";
import type { ProbeDeps } from "./probe-tick";

/** Sonde des pages contre un serveur HTTP local et une base SQLite temporaire : aucun appel réseau vers l'extérieur. */

type Behavior = { status: number; noHead?: boolean } | "hang" | "cut";

let t: TestDb;
let tick: typeof import("./probe-tick");
let server: http.Server;
let port = 0;
let siteId: string;
let clock = new Date("2026-10-22T08:00:00Z");
const routes = new Map<string, Behavior>();
const seen: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? "/";
    seen.push(`${req.method} ${path}`);
    const b = routes.get(path) ?? { status: 404 };
    if (b === "hang") return; // jamais de réponse
    if (b === "cut") return req.socket.destroy();
    if (b.noHead && req.method === "HEAD") {
      res.writeHead(405);
      return res.end();
    }
    res.writeHead(b.status, b.status >= 300 && b.status < 400 ? { Location: "/ailleurs" } : {});
    res.end(req.method === "HEAD" ? undefined : "corps");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  t = await openTestDb("mc-probe-");
  tick = await import("./probe-tick");
}, 60_000);

afterAll(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  await t?.close();
});

beforeEach(async () => {
  routes.clear();
  seen.length = 0;
  clock = new Date("2026-10-22T08:00:00Z");
  await t.db.prisma.seoKeyword.deleteMany();
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  routes.set("/", { status: 200 });
});

const prisma = () => t.db.prisma;

/** Dépendances de test : fetcher avec crochets locaux, accueil sur le serveur local, horloge pilotée. */
function deps(over: Partial<ProbeDeps> = {}): Partial<ProbeDeps> {
  return {
    createFetcher: (o: GuardedFetcherOptions) =>
      createGuardedFetcher({ ...o, testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: () => true } }),
    siteBaseUrl: (site) => `http://${site.domain}:${port}/`,
    now: () => clock,
    timeoutMs: 400,
    ...over,
  };
}
const run = async (minutes = 30) => {
  clock = new Date(clock.getTime() + minutes * 60_000);
  return tick.seoPageProbeTick(deps());
};
const track = (path: string, id = siteId) =>
  prisma().seoKeyword.create({ data: { siteId: id, seoSiteId: id, siteDomain: "exemple.com", query: `mot ${path}`, status: "TRACKED", page: path } });
const alerts = () => prisma().seoAlert.findMany({ where: { siteId, kind: "page_error" }, orderBy: { firstSeenAt: "asc" } });
const probe = (path: string) => prisma().seoPageProbe.findFirst({ where: { siteId, url: `http://exemple.com:${port}${path}` } });

describe("seoPageProbeTick", () => {
  it("contrôle l'accueil seul sans mot-clé et compte les pages", async () => {
    expect(await run()).toBe(1);
    expect(await probe("/")).toMatchObject({ lastStatus: 200, failures: 0, lastError: null });
    expect(seen).toEqual(["HEAD /"]);
  });

  it("1 échec : pas d'alerte ; 2 échecs : alerte ; pas de doublon au 3e passage ; retour en 200 : résolue", async () => {
    routes.set("/", { status: 503 });
    await run();
    expect((await probe("/"))?.failures).toBe(1);
    expect(await alerts()).toHaveLength(0);

    await run();
    let list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: "OPEN", severity: "critical", subject: `http://exemple.com:${port}/` });
    expect(list[0].title).toBe("Page en erreur : / (HTTP 503)");
    const key = list[0].dedupKey;

    await run();
    list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0].dedupKey).toBe(key);
    expect((await probe("/"))?.failures).toBe(3);

    routes.set("/", { status: 200 });
    await run();
    list = await alerts();
    expect(list[0]).toMatchObject({ status: "RESOLVED", autoResolved: true });
    expect((await probe("/"))?.failures).toBe(0);
  });

  it("garde la même alerte quand la panne passe minuit", async () => {
    routes.set("/", { status: 500 });
    await run();
    await run();
    const key = (await alerts())[0].dedupKey;
    clock = new Date("2026-10-23T07:00:00Z");
    await run();
    const list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0].dedupKey).toBe(key);
  });

  it("une alerte résolue à la main ne revient pas tant que la panne dure", async () => {
    routes.set("/", { status: 500 });
    await run();
    await run();
    await prisma().seoAlert.updateMany({ where: { siteId }, data: { status: "RESOLVED", resolvedAt: clock, autoResolved: false } });
    for (let i = 0; i < 3; i++) await run();
    const list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe("RESOLVED");
  });

  it("une redirection compte comme une bonne réponse (non suivie)", async () => {
    await track("/redir");
    routes.set("/redir", { status: 301 });
    await run();
    expect(await probe("/redir")).toMatchObject({ lastStatus: 301, failures: 0 });
    expect(seen.filter((s) => s.includes("/ailleurs"))).toEqual([]);
  });

  it("HEAD refusée (405) : le GET fait foi", async () => {
    await track("/nohead");
    routes.set("/nohead", { status: 200, noHead: true });
    await run();
    expect(await probe("/nohead")).toMatchObject({ lastStatus: 200, failures: 0 });
    expect(seen).toContain("HEAD /nohead");
    expect(seen).toContain("GET /nohead");
  });

  it("une page en 404 alerte en gravité warning", async () => {
    await track("/absent");
    routes.set("/absent", { status: 404 });
    await run();
    await run();
    const list = await alerts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ severity: "warning" });
    expect(list[0].title).toBe("Page en erreur : /absent (HTTP 404)");
  });

  it("une panne réseau ne compte pas et ne remet pas à zéro", async () => {
    await track("/slow");
    await track("/cut");
    routes.set("/slow", "hang");
    routes.set("/cut", "cut");
    await run();
    const slow = await probe("/slow");
    expect(slow).toMatchObject({ lastStatus: null, failures: 0, lastError: "délai dépassé" });
    expect(slow?.lastError).not.toMatch(/exemple|127\.0\.0\.1|http/);
    expect(await probe("/cut")).toMatchObject({ lastStatus: null, failures: 0 });
    // Plusieurs pannes réseau : toujours aucune alerte.
    await run();
    await run();
    expect(await alerts()).toHaveLength(0);

    // Une série d'échecs HTTP déjà commencée est conservée pendant la panne réseau, et l'alerte reste ouverte.
    routes.set("/slow", { status: 500 });
    await run();
    await run();
    expect((await alerts()).filter((a) => a.status === "OPEN")).toHaveLength(1);
    routes.set("/slow", "hang");
    await run();
    expect(await probe("/slow")).toMatchObject({ lastStatus: null, failures: 2 });
    expect((await alerts()).filter((a) => a.status === "OPEN")).toHaveLength(1);
  });

  it("limite la liste à 20 pages", async () => {
    for (let i = 0; i < 30; i++) await track(`/p${i}`);
    expect(await run()).toBe(20);
    expect(await prisma().seoPageProbe.count({ where: { siteId } })).toBe(20);
  });

  it("ignore un site archivé", async () => {
    await prisma().site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });
    expect(await run()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("alertes éteintes : aucune sonde, alertes ouvertes résolues", async () => {
    routes.set("/", { status: 500 });
    await run();
    await run();
    expect((await alerts())[0].status).toBe("OPEN");
    await prisma().seoSiteAlertSettings.create({ data: { siteId, pageError: false } });
    seen.length = 0;
    expect(await run()).toBe(0);
    expect(seen).toEqual([]);
    expect((await alerts())[0]).toMatchObject({ status: "RESOLVED", autoResolved: true });
    expect(await prisma().seoPageProbe.count({ where: { siteId } })).toBe(0);
  });

  it("interrupteur général éteint : aucune sonde", async () => {
    await prisma().seoSiteAlertSettings.create({ data: { siteId, enabled: false } });
    expect(await run()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("une page retirée de la liste voit sa ligne supprimée et son alerte résolue", async () => {
    await track("/vieille");
    routes.set("/vieille", { status: 500 });
    await run();
    await run();
    expect((await alerts()).filter((a) => a.status === "OPEN")).toHaveLength(1);
    await prisma().seoKeyword.deleteMany();
    await run();
    expect(await probe("/vieille")).toBeNull();
    expect((await alerts())[0]).toMatchObject({ status: "RESOLVED", autoResolved: true });
  });

  it("un site qui plante n'arrête pas les autres", async () => {
    const other = (await seedSite(t, { name: "B", domain: "autre.com", scopeValue: "autre.com" })).id;
    let first = true;
    const checked = await tick.seoPageProbeTick(
      deps({
        createFetcher: (o) => {
          if (first && o.domain === "exemple.com") {
            first = false;
            throw new Error("boum https://secret@exemple.com");
          }
          return deps().createFetcher!(o);
        },
        siteBaseUrl: (s) => `http://${s.domain}:${port}/`,
      }),
    );
    expect(checked).toBe(1);
    expect(await prisma().seoPageProbe.count({ where: { siteId: other } })).toBe(1);
  });
});

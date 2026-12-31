import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/** Routes des alertes SEO sur une base SQLite réelle : statuts, isolation par site, corps borné. */

let t: TestDb;
let siteId: string;
let otherId: string;
type Handler = (req: Request, ctx: never) => Promise<Response>;
let list: Handler;
let patchAlert: Handler;
let getSettings: Handler;
let putSettings: Handler;
let getEmail: Handler;
let putEmail: Handler;
let getRules: Handler;
let postRule: Handler;
let patchRule: Handler;
let deleteRule: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-alertes-routes-");
  list = (await import("./route")).GET as never;
  patchAlert = (await import("./[alertId]/route")).PATCH as never;
  getSettings = (await import("./reglages/route")).GET as never;
  putSettings = (await import("./reglages/route")).PUT as never;
  getEmail = (await import("./reglages/email/route")).GET as never;
  putEmail = (await import("./reglages/email/route")).PUT as never;
  getRules = (await import("./regles/route")).GET as never;
  postRule = (await import("./regles/route")).POST as never;
  patchRule = (await import("./regles/[ruleId]/route")).PATCH as never;
  deleteRule = (await import("./regles/[ruleId]/route")).DELETE as never;
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  const p = t.db.prisma;
  await p.seoAlert.deleteMany();
  await p.seoAlertRule.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  siteId = (await seedSite(t)).id;
  otherId = (await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" })).id;
});

let n = 0;
const mkAlert = (site: string, over: Record<string, unknown> = {}) =>
  t.db.prisma.seoAlert.create({ data: { siteId: site, kind: "position_drop", dedupKey: `seo:route:${++n}`, subject: "s", title: "t", ...over } });

const call = (h: Handler, method: string, params: Record<string, string>, opts: { qs?: string; body?: unknown; raw?: BodyInit } = {}) => {
  const init: RequestInit & { duplex?: string } = { method };
  if (opts.raw !== undefined) init.body = opts.raw;
  else if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  if (init.body) init.duplex = "half";
  return h(new Request(`http://localhost/api/seo/x/alertes${opts.qs ?? ""}`, init), { params: Promise.resolve(params) } as never);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe("GET /alertes", () => {
  it("liste, filtre et pagine", async () => {
    await mkAlert(siteId, { severity: "critical" });
    await mkAlert(siteId, { severity: "info" });
    await mkAlert(otherId);
    const res = await call(list, "GET", { siteId }, { qs: "?severity=critical" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body).toMatchObject({ total: 1, page: 1, pageSize: 50 });
    expect(body.alerts).toHaveLength(1);
    expect((await json(await call(list, "GET", { siteId }, { qs: "?limit=1&page=2" }))).alerts).toHaveLength(1);
  });

  it("refuse un paramètre inconnu (400) et un site inconnu (404)", async () => {
    const bad = await call(list, "GET", { siteId }, { qs: "?zzz=1" });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error).toMatch(/zzz/);
    expect((await call(list, "GET", { siteId: "inconnu" })).status).toBe(404);
  });

  it("cohérence réglages : PUT /reglages { leaveTop10: false } résout immédiatement OPEN/SEEN, GET /alertes filtre par défaut et includeDisabled=true réaffiche", async () => {
    const openLeave = await mkAlert(siteId, { kind: "leave_top10", status: "OPEN", title: "sortie-open" });
    const seenLeave = await mkAlert(siteId, { kind: "leave_top10", status: "SEEN", title: "sortie-seen" });
    const openDrop = await mkAlert(siteId, { kind: "position_drop", status: "OPEN", title: "chute-open" });

    const put = await call(putSettings, "PUT", { siteId }, { body: { leaveTop10: false } });
    expect(put.status).toBe(200);
    expect((await json(put)).settings.leaveTop10).toBe(false);

    // Résolution immédiate et synchrone en base pour OPEN et SEEN du type désactivé.
    for (const id of [openLeave.id, seenLeave.id]) {
      const row = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe("RESOLVED");
      expect(row.autoResolved).toBe(true);
      expect(row.resolvedAt).not.toBeNull();
      expect(JSON.parse(row.detail).note).toContain("Règle désactivée dans les réglages");
    }
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: openDrop.id } })).status).toBe("OPEN");

    // GET /alertes sans includeDisabled exclut leave_top10 (même avec status=RESOLVED ou kind=leave_top10).
    const def = await json(await call(list, "GET", { siteId }));
    expect(def.total).toBe(1);
    expect(def.alerts.map((a: { title: string }) => a.title)).toEqual(["chute-open"]);
    expect((await json(await call(list, "GET", { siteId }, { qs: "?status=RESOLVED" }))).total).toBe(0);
    expect((await json(await call(list, "GET", { siteId }, { qs: "?kind=leave_top10" }))).total).toBe(0);

    // GET /alertes?includeDisabled=true réaffiche l'historique complet.
    const withDisabled = await json(await call(list, "GET", { siteId }, { qs: "?includeDisabled=true" }));
    expect(withDisabled.total).toBe(3);
    expect(withDisabled.alerts.map((a: { title: string }) => a.title).sort()).toEqual(["chute-open", "sortie-open", "sortie-seen"]);
    expect((await json(await call(list, "GET", { siteId }, { qs: "?kind=leave_top10&includeDisabled=true" }))).total).toBe(2);
  });
});

describe("reglages/email", () => {
  it("GET : désactivé par défaut, sans rien écrire en base", async () => {
    const res = await call(getEmail, "GET", { siteId });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ email: { enabled: false, to: null } });
    expect(await t.db.prisma.seoSiteAlertSettings.count()).toBe(0);
    expect((await call(getEmail, "GET", { siteId: "inconnu" })).status).toBe(404);
  });

  it("PUT : enregistre l'adresse en minuscules puis active, sans toucher aux autres réglages", async () => {
    await call(putSettings, "PUT", { siteId }, { body: { positionDropPlaces: 9 } });
    const saved = await call(putEmail, "PUT", { siteId }, { body: { to: "  Moi@Exemple.COM " } });
    expect(saved.status).toBe(200);
    expect(await json(saved)).toEqual({ email: { enabled: false, to: "moi@exemple.com" } });
    const on = await call(putEmail, "PUT", { siteId }, { body: { enabled: true } });
    expect(await json(on)).toEqual({ email: { enabled: true, to: "moi@exemple.com" } });
    expect(await json(await call(getEmail, "GET", { siteId }))).toEqual({ email: { enabled: true, to: "moi@exemple.com" } });
    const settings = (await json(await call(getSettings, "GET", { siteId }))).settings;
    expect(settings.positionDropPlaces).toBe(9);
    expect(settings).not.toHaveProperty("emailEnabled");
    // un autre site n'est pas touché
    expect(await json(await call(getEmail, "GET", { siteId: otherId }))).toEqual({ email: { enabled: false, to: null } });
  });

  it("PUT : activer sans adresse valide, adresse invalide ou multiple, corps vide : 400", async () => {
    const MSG = "Indiquez une adresse e-mail valide pour recevoir les alertes.";
    for (const body of [{ enabled: true }, { enabled: true, to: null }, { enabled: true, to: "pas-une-adresse" }, { to: "a@b.com, c@d.com" }, { to: "a@b.com\nbcc: x@y.com" }, { to: `${"a".repeat(250)}@b.com` }]) {
      const res = await call(putEmail, "PUT", { siteId }, { body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await json(res)).error).toBe(MSG);
    }
    expect((await call(putEmail, "PUT", { siteId }, { body: {} })).status).toBe(400);
    expect((await call(putEmail, "PUT", { siteId }, { body: { enabled: "oui" } })).status).toBe(400);
    expect((await call(putEmail, "PUT", { siteId }, { body: { enabled: false, autre: 1 } })).status).toBe(400);
    expect(await t.db.prisma.seoSiteAlertSettings.count()).toBe(0);
  });

  it("PUT : effacer l'adresse d'un site activé est refusé ; désactiver puis effacer fonctionne", async () => {
    await call(putEmail, "PUT", { siteId }, { body: { enabled: true, to: "a@b.com" } });
    expect((await call(putEmail, "PUT", { siteId }, { body: { to: "" } })).status).toBe(400);
    const res = await call(putEmail, "PUT", { siteId }, { body: { enabled: false, to: null } });
    expect(await json(res)).toEqual({ email: { enabled: false, to: null } });
  });

  it("PUT : site inconnu (404) et corps trop gros (400)", async () => {
    expect((await call(putEmail, "PUT", { siteId: "inconnu" }, { body: { enabled: false } })).status).toBe(404);
    const res = await call(putEmail, "PUT", { siteId }, { raw: JSON.stringify({ to: "a".repeat(10_000) }) });
    expect(res.status).toBe(400);
  });
});

describe("PATCH /alertes/[alertId]", () => {
  it("change le statut ; 404 pour l'alerte d'un autre site ; 400 pour un statut inconnu", async () => {
    const a = await mkAlert(siteId);
    const ok = await call(patchAlert, "PATCH", { siteId, alertId: a.id }, { body: { status: "RESOLVED" } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).alert).toMatchObject({ status: "RESOLVED", autoResolved: false });
    const foreign = await mkAlert(otherId);
    expect((await call(patchAlert, "PATCH", { siteId, alertId: foreign.id }, { body: { status: "SEEN" } })).status).toBe(404);
    expect((await call(patchAlert, "PATCH", { siteId, alertId: a.id }, { body: { status: "X" } })).status).toBe(400);
  });
});

describe("réglages", () => {
  it("GET renvoie les défauts, PUT fusionne un corps partiel et refuse les valeurs hors bornes", async () => {
    expect((await json(await call(getSettings, "GET", { siteId }))).settings).toMatchObject({ enabled: true, positionDropPlaces: 5 });
    const put = await call(putSettings, "PUT", { siteId }, { body: { positionDropPlaces: 9 } });
    expect(put.status).toBe(200);
    expect((await json(put)).settings).toMatchObject({ positionDropPlaces: 9, trafficDropPct: 30 });
    expect((await call(putSettings, "PUT", { siteId }, { body: { positionDropPlaces: 500 } })).status).toBe(400);
    expect((await call(putSettings, "PUT", { siteId: "inconnu" }, { body: { enabled: false } })).status).toBe(404);
  });

  it("cannibalisation : défauts (activée, 10 places), enregistrement partiel, bornes, autre site intact", async () => {
    expect((await json(await call(getSettings, "GET", { siteId }))).settings).toMatchObject({ cannibalisation: true, cannibalisationPlaces: 10 });
    const put = await call(putSettings, "PUT", { siteId }, { body: { cannibalisation: false, cannibalisationPlaces: 15 } });
    expect(put.status).toBe(200);
    expect((await json(put)).settings).toMatchObject({ cannibalisation: false, cannibalisationPlaces: 15, positionDropPlaces: 5 });
    for (const body of [{ cannibalisationPlaces: 0 }, { cannibalisationPlaces: 101 }, { cannibalisationPlaces: 2.5 }, { cannibalisation: "oui" }]) {
      expect((await call(putSettings, "PUT", { siteId }, { body })).status).toBe(400);
    }
    expect((await json(await call(getSettings, "GET", { siteId }))).settings).toMatchObject({ cannibalisation: false, cannibalisationPlaces: 15 });
    expect((await json(await call(getSettings, "GET", { siteId: otherId }))).settings).toMatchObject({ cannibalisation: true, cannibalisationPlaces: 10 });
  });
});

describe("règles", () => {
  const body = { name: "R", target: "tag", tag: "Marque", condition: "drop", threshold: 3 };

  it("POST crée (201), GET liste, PATCH modifie, DELETE supprime et garde l'alerte", async () => {
    const created = await call(postRule, "POST", { siteId }, { body });
    expect(created.status).toBe(201);
    const rule = (await json(created)).rule;
    expect(rule.tag).toBe("marque");
    expect((await json(await call(getRules, "GET", { siteId }))).rules).toHaveLength(1);
    const upd = await call(patchRule, "PATCH", { siteId, ruleId: rule.id }, { body: { threshold: 4 } });
    expect((await json(upd)).rule.threshold).toBe(4);
    const alert = await mkAlert(siteId, { kind: "custom", ruleId: rule.id });
    expect((await call(deleteRule, "DELETE", { siteId, ruleId: rule.id })).status).toBe(200);
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: alert.id } })).ruleId).toBeNull();
  });

  it("PATCH qui laisserait une règle orpheline : 400", async () => {
    const tagRule = (await json(await call(postRule, "POST", { siteId }, { body }))).rule;
    const res = await call(patchRule, "PATCH", { siteId, ruleId: tagRule.id }, { body: { tag: null } });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toBe("Choisissez une étiquette.");
    const kw = await t.db.prisma.seoKeyword.create({ data: { siteId: "umami-orphan", seoSiteId: siteId, siteDomain: "exemple.com", query: "orphelin", status: "TRACKED" } });
    const kwRule = (await json(await call(postRule, "POST", { siteId }, { body: { name: "K", target: "keyword", keywordId: kw.id, condition: "drop", threshold: 3 } }))).rule;
    const res2 = await call(patchRule, "PATCH", { siteId, ruleId: kwRule.id }, { body: { keywordId: null } });
    expect(res2.status).toBe(400);
    expect((await json(res2)).error).toBe("Choisissez un mot-clé.");
    // La règle est restée intacte.
    expect((await t.db.prisma.seoAlertRule.findUniqueOrThrow({ where: { id: kwRule.id } })).keywordId).toBe(kw.id);
  });

  it("isole les sites (404) et applique la limite (409)", async () => {
    const rule = (await json(await call(postRule, "POST", { siteId }, { body }))).rule;
    expect((await call(patchRule, "PATCH", { siteId: otherId, ruleId: rule.id }, { body: { threshold: 2 } })).status).toBe(404);
    expect((await call(deleteRule, "DELETE", { siteId: otherId, ruleId: rule.id })).status).toBe(404);
    for (let i = 0; i < 9; i++) expect((await call(postRule, "POST", { siteId }, { body })).status).toBe(201);
    const res = await call(postRule, "POST", { siteId }, { body });
    expect(res.status).toBe(409);
    expect((await json(res)).error).toBe("Vous avez atteint la limite de 10 règles par site.");
  });

  it("refuse un mot-clé d'un autre site (400)", async () => {
    const kw = await t.db.prisma.seoKeyword.create({ data: { siteId: "legacy", siteDomain: "autre.com", query: "autre", seoSiteId: otherId } });
    const res = await call(postRule, "POST", { siteId }, { body: { name: "R", target: "keyword", keywordId: kw.id, condition: "drop", threshold: 3 } });
    expect(res.status).toBe(400);
  });
});

describe("corps borné à 16 Ko", () => {
  const CHUNK = 4_000;
  const big = () => {
    const stats = { pulled: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (stats.pulled >= 20) return c.close();
        stats.pulled++;
        c.enqueue(new Uint8Array(CHUNK).fill(0x20));
      },
      cancel() {
        stats.cancelled = true;
      },
    });
    return { stream, stats };
  };

  it("PUT reglages : corps trop gros refusé (400) et flux annulé", async () => {
    const { stream, stats } = big();
    const res = await call(putSettings, "PUT", { siteId }, { raw: stream });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/trop volumineux/);
    expect(stats.cancelled).toBe(true);
    expect(stats.pulled).toBeLessThan(20);
  });

  it("POST regles : corps trop gros refusé (400)", async () => {
    const { stream } = big();
    expect((await call(postRule, "POST", { siteId }, { raw: stream })).status).toBe(400);
  });

  it("PATCH alerte : corps trop gros refusé (400)", async () => {
    const a = await mkAlert(siteId);
    const { stream } = big();
    expect((await call(patchAlert, "PATCH", { siteId, alertId: a.id }, { raw: stream })).status).toBe(400);
  });
});

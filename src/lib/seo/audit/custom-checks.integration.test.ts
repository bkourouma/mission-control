import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";
import type { FilterGroup } from "./types-filter";

/** Contrôles personnalisés (CRUD et évaluation par lots) contre une VRAIE base SQLite temporaire. */

let t: TestDb;
let cc: typeof import("./custom-checks");
let HttpErrorCls: typeof import("@/lib/http").HttpError;
let siteId: string;

beforeAll(async () => {
  t = await openTestDb("mc-custom-checks-");
  cc = await import("./custom-checks");
  HttpErrorCls = (await import("@/lib/http")).HttpError;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

const slow: FilterGroup = { combinator: "and", children: [{ field: "responseMs", op: "gt", value: 1000 }] };
const valid = (over: Record<string, unknown> = {}) => ({ name: "Pages lentes", severity: "WARNING", report: "performance", filter: slow, ...over });

async function expectHttp(p: Promise<unknown>, status: number, re?: RegExp) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(HttpErrorCls);
  expect((e as InstanceType<typeof HttpErrorCls>).status).toBe(status);
  if (re) expect((e as Error).message).toMatch(re);
}

describe("création et validation", () => {
  it("crée un contrôle (nom rogné, activé par défaut, filtre relu)", async () => {
    const c = await cc.createCustomCheck(siteId, valid({ name: "  Pages lentes  " }));
    expect(c).toMatchObject({ siteId, name: "Pages lentes", severity: "WARNING", report: "performance", enabled: true, filterError: null });
    expect(c.filter).toEqual(slow);
    expect(c.createdAt).toBeInstanceOf(Date);
    expect(c.updatedAt).toBeInstanceOf(Date);
    expect(await cc.getCustomCheck(siteId, c.id)).toEqual(c);
  });

  it("rapport facultatif", async () => {
    const c = await cc.createCustomCheck(siteId, valid({ report: undefined }));
    expect(c.report).toBeNull();
  });

  it.each([
    [valid({ name: "   " }), /nom est obligatoire/],
    [valid({ name: "x".repeat(81) }), /80 caractères/],
    [valid({ severity: "FATAL" }), /Niveau inconnu/],
    [valid({ report: "inconnu" }), /Rapport inconnu/],
    [valid({ filter: { combinator: "and", children: [] } }), /groupe de filtres/],
    [valid({ filter: { combinator: "and", children: [{ field: "zzz", op: "eq", value: "x" }] } }), /Champ inconnu/],
    [valid({ filter: "pas du json" }), /JSON/],
    [valid({ filter: { combinator: "and", children: [{ field: "title", op: "contains", value: "50%" }] } }), /ne sont pas permis/],
    [valid({ filter: undefined }), /./],
    [null, /./],
  ])("refuse l'entrée %j (400, message français)", async (input, re) => {
    await expectHttp(cc.createCustomCheck(siteId, input), 400, re);
    expect(await cc.listCustomChecks(siteId)).toHaveLength(0);
  });

  it("accepte un nom de 80 caractères", async () => {
    const c = await cc.createCustomCheck(siteId, valid({ name: "x".repeat(80) }));
    expect(c.name).toHaveLength(80);
  });

  it("site inexistant : 404", async () => {
    await expectHttp(cc.createCustomCheck("inconnu", valid()), 404, /Site introuvable/);
  });

  it("plafond de 50 par site : 409, un autre site n'est pas touché", async () => {
    expect(cc.MAX_CUSTOM_CHECKS_PER_SITE).toBe(50);
    await t.db.prisma.siteCustomCheck.createMany({
      data: Array.from({ length: 50 }, (_, i) => ({ siteId, name: `c${i}`, severity: "NOTICE", filter: JSON.stringify(slow) })),
    });
    await expectHttp(cc.createCustomCheck(siteId, valid()), 409, /50 contrôles/);
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await expect(cc.createCustomCheck(other.id, valid())).resolves.toMatchObject({ siteId: other.id });
  });

  it("concurrence : 60 créations simultanées sur un site vide = exactement 50 créées, 10 refusées en 409", async () => {
    const results = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => cc.createCustomCheck(siteId, valid({ name: `c${i}` }))));
    const ok = results.filter((r) => r.status === "fulfilled");
    const ko = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(50);
    expect(ko).toHaveLength(10);
    for (const r of ko) {
      expect(r.reason).toBeInstanceOf(HttpErrorCls);
      expect((r.reason as InstanceType<typeof HttpErrorCls>).status).toBe(409);
      expect((r.reason as Error).message).toBe("Un site compte 50 contrôles personnalisés au plus.");
    }
    expect(await t.db.prisma.siteCustomCheck.count({ where: { siteId } })).toBe(50);
  });

  it("filtre démesuré (plus de 20 000 caractères) : 400 à la création et à la mise à jour, avant toute validation", async () => {
    const huge = { combinator: "and", children: [{ field: "title", op: "eq", value: "x".repeat(20_001) }] };
    await expectHttp(cc.createCustomCheck(siteId, valid({ filter: huge })), 400, /trop volumineux/);
    await expectHttp(cc.createCustomCheck(siteId, valid({ filter: JSON.stringify(huge) })), 400, /trop volumineux/);
    const c = await cc.createCustomCheck(siteId, valid());
    await expectHttp(cc.updateCustomCheck(siteId, c.id, { filter: huge }), 400, /trop volumineux/);
    expect(await t.db.prisma.siteCustomCheck.count({ where: { siteId } })).toBe(1);
  });
});

describe("lecture, mise à jour, suppression", () => {
  it("liste dans l'ordre de création, isolée par site", async () => {
    const a = await cc.createCustomCheck(siteId, valid({ name: "A" }));
    const b = await cc.createCustomCheck(siteId, valid({ name: "B" }));
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await cc.createCustomCheck(other.id, valid({ name: "Z" }));
    // Deux créations successives peuvent tomber dans la même milliseconde : on fixe des dates distinctes
    // pour que l'ordre de création soit déterministe.
    await t.db.prisma.siteCustomCheck.update({ where: { id: a.id }, data: { createdAt: new Date("2026-01-01T00:00:00.000Z") } });
    await t.db.prisma.siteCustomCheck.update({ where: { id: b.id }, data: { createdAt: new Date("2026-01-01T00:00:01.000Z") } });
    expect((await cc.listCustomChecks(siteId)).map((x) => x.id)).toEqual([a.id, b.id]);
    expect(await cc.listCustomChecks("inconnu")).toEqual([]);
  });

  it("même date de création : tri stable par identifiant, d'un appel à l'autre", async () => {
    const at = new Date("2026-01-01T00:00:00.000Z");
    const created = [];
    for (const name of ["A", "B", "C"]) created.push(await cc.createCustomCheck(siteId, valid({ name })));
    await t.db.prisma.siteCustomCheck.updateMany({ where: { siteId }, data: { createdAt: at } });
    const attendu = created.map((x) => x.id).sort();
    expect((await cc.listCustomChecks(siteId)).map((x) => x.id)).toEqual(attendu);
    expect((await cc.listCustomChecks(siteId)).map((x) => x.id)).toEqual(attendu);
    expect((await cc.loadActiveCustomChecks(siteId)).map((x) => x.id)).toEqual(attendu);
  });

  it("get d'un contrôle d'un autre site : 404", async () => {
    const c = await cc.createCustomCheck(siteId, valid());
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await expectHttp(cc.getCustomCheck(other.id, c.id), 404);
    await expectHttp(cc.getCustomCheck(siteId, "inconnu"), 404);
    await expectHttp(cc.updateCustomCheck(other.id, c.id, { name: "x" }), 404);
    await expectHttp(cc.deleteCustomCheck(other.id, c.id), 404);
    expect(await cc.getCustomCheck(siteId, c.id)).toMatchObject({ name: "Pages lentes" });
  });

  it("met à jour nom, niveau, rapport, filtre et activation ; le reste est conservé", async () => {
    const c = await cc.createCustomCheck(siteId, valid());
    const f2: FilterGroup = { combinator: "or", children: [{ field: "statusCode", op: "gte", value: 500 }] };
    const u = await cc.updateCustomCheck(siteId, c.id, { name: "  Erreurs 5xx ", severity: "ERROR", report: "exploration", filter: f2, enabled: false });
    expect(u).toMatchObject({ id: c.id, name: "Erreurs 5xx", severity: "ERROR", report: "exploration", enabled: false });
    expect(u.filter).toEqual(f2);
    expect(u.updatedAt.getTime()).toBeGreaterThanOrEqual(c.updatedAt.getTime());
    const partial = await cc.updateCustomCheck(siteId, c.id, { enabled: true });
    expect(partial).toMatchObject({ name: "Erreurs 5xx", severity: "ERROR", enabled: true });
    expect((await cc.updateCustomCheck(siteId, c.id, { report: null })).report).toBeNull();
  });

  it("met à jour avec les mêmes validations (400) sans rien modifier", async () => {
    const c = await cc.createCustomCheck(siteId, valid());
    await expectHttp(cc.updateCustomCheck(siteId, c.id, { name: "" }), 400, /nom est obligatoire/);
    await expectHttp(cc.updateCustomCheck(siteId, c.id, { severity: "X" }), 400, /Niveau inconnu/);
    await expectHttp(cc.updateCustomCheck(siteId, c.id, { filter: { combinator: "and", children: [] } }), 400, /groupe de filtres/);
    expect(await cc.getCustomCheck(siteId, c.id)).toMatchObject({ name: "Pages lentes", severity: "WARNING" });
  });

  it("supprime", async () => {
    const c = await cc.createCustomCheck(siteId, valid());
    await cc.deleteCustomCheck(siteId, c.id);
    expect(await cc.listCustomChecks(siteId)).toEqual([]);
    await expectHttp(cc.deleteCustomCheck(siteId, c.id), 404);
  });

  it("un filtre stocké illisible ne plante pas : filter nul, filterError renseigné, ignoré à l'évaluation", async () => {
    const good = await cc.createCustomCheck(siteId, valid({ name: "Bon" }));
    const broken = await t.db.prisma.siteCustomCheck.create({ data: { siteId, name: "Cassé", severity: "ERROR", filter: "{pas du json" } });
    const unknown = await t.db.prisma.siteCustomCheck.create({ data: { siteId, name: "Champ disparu", severity: "ERROR", filter: JSON.stringify({ combinator: "and", children: [{ field: "zzz", op: "eq", value: 1 }] }) } });
    const list = await cc.listCustomChecks(siteId);
    expect(list).toHaveLength(3);
    for (const id of [broken.id, unknown.id]) {
      const row = list.find((x) => x.id === id);
      expect(row?.filter).toBeNull();
      expect(row?.filterError).toMatch(/./);
    }
    expect((await cc.loadActiveCustomChecks(siteId)).map((x) => x.id)).toEqual([good.id]);
    const audit = await seedAudit(t, siteId);
    await seedPages(t, audit.id, [{ responseMs: 5000 }]);
    const brokenDto = list.find((x) => x.id === broken.id)!;
    const drafts: unknown[] = [];
    for await (const d of cc.customIssueDrafts(audit.id, brokenDto)) drafts.push(...d);
    expect(drafts).toEqual([]);
  });
});

describe("évaluation", () => {
  it("customCheckId", () => {
    expect(cc.customCheckId("abc")).toBe("custom:abc");
  });

  it("loadActiveCustomChecks : seuls les contrôles activés, d'un seul site", async () => {
    const a = await cc.createCustomCheck(siteId, valid({ name: "A" }));
    const off = await cc.createCustomCheck(siteId, valid({ name: "B", enabled: false }));
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await cc.createCustomCheck(other.id, valid({ name: "Z" }));
    const active = await cc.loadActiveCustomChecks(siteId);
    expect(active.map((x) => x.id)).toEqual([a.id]);
    expect(active.map((x) => x.id)).not.toContain(off.id);
  });

  it("customCheckMatches : lots d'identifiants croissants, jamais tout d'un coup, borné à l'audit", async () => {
    const audit = await seedAudit(t, siteId);
    const other = await seedAudit(t, siteId);
    const pages = Array.from({ length: 11 }, (_, i) => ({ url: `https://exemple.com/p${i}`, responseMs: i % 2 === 0 ? 5000 : 100 }));
    const ids = await seedPages(t, audit.id, pages);
    await seedPages(t, other.id, [{ url: "https://exemple.com/x", responseMs: 9000 }]);
    const batches: number[][] = [];
    for await (const b of cc.customCheckMatches(audit.id, slow, 2)) batches.push(b);
    expect(batches.map((b) => b.length)).toEqual([2, 2, 2]);
    const flat = batches.flat();
    const expected = pages.filter((p) => p.responseMs === 5000).map((p) => ids.get(p.url)!).sort((x, y) => x - y);
    expect(flat).toEqual(expected);
    expect(flat).toHaveLength(6);
    // Tout dans un seul lot si le lot est grand ; jamais de lot vide.
    const big: number[][] = [];
    for await (const b of cc.customCheckMatches(audit.id, slow, 1000)) big.push(b);
    expect(big).toHaveLength(1);
    // Aucune correspondance : aucun lot. Nombre de correspondances multiple de la taille de lot : pas de lot vide final.
    const none: number[][] = [];
    for await (const b of cc.customCheckMatches(audit.id, { combinator: "and", children: [{ field: "responseMs", op: "gt", value: 99_999 }] }, 2)) none.push(b);
    expect(none).toEqual([]);
    const exact: number[][] = [];
    for await (const b of cc.customCheckMatches(audit.id, slow, 3)) exact.push(b);
    expect(exact.map((b) => b.length)).toEqual([3, 3]);
  });

  it("customIssueDrafts : un problème par page, custom:<id>, niveau du contrôle, détail { name }", async () => {
    const check = await cc.createCustomCheck(siteId, valid({ name: "Lent", severity: "ERROR" }));
    const audit = await seedAudit(t, siteId);
    const ids = await seedPages(t, audit.id, [
      { url: "https://exemple.com/a", responseMs: 3000 },
      { url: "https://exemple.com/b", responseMs: 10 },
      { url: "https://exemple.com/c", responseMs: 4000 },
      { url: "https://exemple.com/d", responseMs: 5000 },
    ]);
    const batches: unknown[][] = [];
    const all = [];
    for await (const b of cc.customIssueDrafts(audit.id, check, 2)) {
      batches.push(b);
      all.push(...b);
    }
    expect(batches.map((b) => b.length)).toEqual([2, 1]);
    expect(all).toEqual(
      ["a", "c", "d"].map((n) => ({ checkId: `custom:${check.id}`, pageId: ids.get(`https://exemple.com/${n}`), severity: "ERROR", detail: { name: "Lent" } })),
    );
  });

  it("un contrôle désactivé est ignoré par le chargement (donc par l'évaluation)", async () => {
    const check = await cc.createCustomCheck(siteId, valid({ enabled: false }));
    expect(await cc.loadActiveCustomChecks(siteId)).toEqual([]);
    await cc.updateCustomCheck(siteId, check.id, { enabled: true });
    expect((await cc.loadActiveCustomChecks(siteId)).map((x) => x.id)).toEqual([check.id]);
  });

  it("previewCustomCheck : nombre de pages concernées, isolé par audit", async () => {
    const a1 = await seedAudit(t, siteId);
    const a2 = await seedAudit(t, siteId);
    await seedPages(t, a1.id, [{ responseMs: 5000 }, { responseMs: 10 }, { responseMs: 7000 }]);
    await seedPages(t, a2.id, [{ responseMs: 5000 }]);
    expect(await cc.previewCustomCheck(a1.id, slow)).toEqual({ matchCount: 2 });
    expect(await cc.previewCustomCheck(a2.id, slow)).toEqual({ matchCount: 1 });
  });

  it("isolation entre sites : un audit d'un autre site n'est jamais lu avec l'identifiant d'un autre audit", async () => {
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const aOther = await seedAudit(t, other.id);
    await seedPages(t, aOther.id, [{ responseMs: 9000 }]);
    const mine = await seedAudit(t, siteId);
    await seedPages(t, mine.id, [{ responseMs: 10 }]);
    const out: number[] = [];
    for await (const b of cc.customCheckMatches(mine.id, slow)) out.push(...b);
    expect(out).toEqual([]);
  });
});

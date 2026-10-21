import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";

import { openTestDb, resetAuditTables, seedSite, type TestDb } from "./checks-logic-dbkit";

/** Le corps réel de checks-run.ts est écrit ailleurs : on ne vérifie ici que l'appel. */
const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>(async () => undefined));
vi.mock("./checks-run", () => ({ reevaluateAudit, finalizeAudit: vi.fn() }));

let t: TestDb;
let st: typeof import("./checks-logic-settings");

beforeAll(async () => {
  t = await openTestDb("mc-settings-");
  st = await import("./checks-logic-settings");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  reevaluateAudit.mockClear();
});

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp | string) {
  const err = (await p.then(
    () => null,
    (e: unknown) => e,
  )) as { status?: number; message?: string } | null;
  expect(err, "une erreur était attendue").not.toBeNull();
  expect(err?.status).toBe(status);
  if (message) expect(err?.message).toMatch(message);
}

const overrideCount = (siteId: string) => t.db.prisma.siteCheckOverride.count({ where: { siteId } });

describe("listChecks", () => {
  it("renvoie les contrôles du catalogue dans l'ordre, aux valeurs par défaut", async () => {
    const site = await seedSite(t);
    const list = await st.listChecks(site.id);
    expect(list.map((c) => c.id)).toEqual(AUDIT_CHECKS.map((c) => c.id));
    expect(list).toHaveLength(110);
    for (const c of list) {
      expect(c.enabled).toBe(true);
      expect(c.overridden).toBe(false);
      expect(c.severity).toBe(c.defaultSeverity);
    }
    expect(list.find((c) => c.id === "redirect-chain")?.params).toEqual({ maxHops: 1 });
    expect(list.find((c) => c.id === "response-fast")?.informational).toBe(true);
  });

  it("refuse un site inconnu (404)", async () => {
    await expectHttp(st.listChecks("inconnu"), 404);
  });
});

describe("patchCheck", () => {
  it("change le niveau et désactive un contrôle (surcharge)", async () => {
    const site = await seedSite(t);
    const a = await st.patchCheck(site.id, "title-too-long", { severity: "ERROR" });
    expect(a).toMatchObject({ id: "title-too-long", severity: "ERROR", enabled: true, overridden: true, defaultSeverity: "WARNING" });
    const b = await st.patchCheck(site.id, "title-too-long", { enabled: false });
    expect(b).toMatchObject({ severity: "ERROR", enabled: false, overridden: true });
    expect(await overrideCount(site.id)).toBe(1);
    const list = await st.listChecks(site.id);
    expect(list.find((c) => c.id === "title-too-long")).toMatchObject({ severity: "ERROR", enabled: false, overridden: true });
    expect(list.filter((c) => c.overridden)).toHaveLength(1);
  });

  it("supprime la ligne quand le résultat revient aux valeurs par défaut", async () => {
    const site = await seedSite(t);
    await st.patchCheck(site.id, "title-too-long", { enabled: false, severity: "NOTICE" });
    expect(await overrideCount(site.id)).toBe(1);
    // Réactivé mais niveau encore surchargé : la ligne reste.
    await st.patchCheck(site.id, "title-too-long", { enabled: true });
    expect(await overrideCount(site.id)).toBe(1);
    const back = await st.patchCheck(site.id, "title-too-long", { severity: null });
    expect(back).toMatchObject({ severity: "WARNING", enabled: true, overridden: false });
    expect(await overrideCount(site.id)).toBe(0);
  });

  it("n'écrit aucune ligne inutile pour une demande déjà conforme aux valeurs par défaut", async () => {
    const site = await seedSite(t);
    const r = await st.patchCheck(site.id, "title-too-long", { enabled: true, severity: null });
    expect(r.overridden).toBe(false);
    expect(await overrideCount(site.id)).toBe(0);
  });

  it("ne mélange pas les sites", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await st.patchCheck(site.id, "title-too-long", { enabled: false });
    const list = await st.listChecks(other.id);
    expect(list.find((c) => c.id === "title-too-long")?.enabled).toBe(true);
  });

  it("refuse un contrôle informatif (400)", async () => {
    const site = await seedSite(t);
    await expectHttp(st.patchCheck(site.id, "response-fast", { enabled: false }), 400, "Ce contrôle est informatif : il n'a ni niveau ni état à régler.");
    expect(await overrideCount(site.id)).toBe(0);
  });

  it.each([
    ["corps vide", {}],
    ["corps nul", null],
    ["texte", "x"],
    ["enabled non booléen", { enabled: "oui" }],
    ["niveau inconnu", { severity: "CRITICAL" }],
    ["niveau numérique", { severity: 3 }],
  ])("refuse un corps invalide (%s) avec un 400", async (_nom, body) => {
    const site = await seedSite(t);
    await expectHttp(st.patchCheck(site.id, "title-too-long", body), 400);
    expect(await overrideCount(site.id)).toBe(0);
  });

  it("répond 404 pour un contrôle ou un site inconnu", async () => {
    const site = await seedSite(t);
    await expectHttp(st.patchCheck(site.id, "n-existe-pas", { enabled: false }), 404);
    await expectHttp(st.patchCheck("inconnu", "title-too-long", { enabled: false }), 404);
  });
});

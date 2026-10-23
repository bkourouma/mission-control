import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { EMPTY_EVALUATION, type EvalInput, type OpenAlertRef } from "./eval-types";
import { DEFAULT_SITE_ALERT_SETTINGS, newBlockingIssueKey } from "./types";

/** Évaluateur des nouveaux problèmes bloquants contre une VRAIE base SQLite temporaire (comparaison réelle de deux audits). */

let t: TestDb;
let audit: typeof import("./audit-eval");

beforeAll(async () => {
  t = await openTestDb("mc-alert-audit-");
  audit = await import("./audit-eval");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const u = (n: string) => `https://exemple.com/${n}`;

const ERROR_CHECKS = ["e-", "page-http", "page-no-response", "cert-"];

type Spec = { pages: string[]; issues?: [string, string | null][]; over?: Record<string, unknown> };

async function makeAudit(siteId: string, daysAgo: number, spec: Spec) {
  const a = await seedAudit(t, siteId, { status: "SUCCESS", startedAt: ago(daysAgo), finishedAt: ago(daysAgo), pagesCrawled: spec.pages.length, healthScore: 80, ...spec.over });
  const ids = await seedPages(t, a.id, spec.pages.map((url) => ({ url })));
  const data = (spec.issues ?? []).map(([checkId, url]) => ({ auditId: a.id, checkId, pageId: url ? (ids.get(url) as number) : null, severity: ERROR_CHECKS.some((p) => checkId.startsWith(p)) ? "ERROR" : "WARNING" }));
  if (data.length) await t.db.prisma.auditIssue.createMany({ data });
  return a;
}

function input(siteId: string, over: Partial<EvalInput> = {}): EvalInput {
  return { site: { id: siteId, name: "Test", domain: "exemple.com" }, settings: { ...DEFAULT_SITE_ALERT_SETTINGS }, rules: [], openAlerts: [], now: new Date(), ...over };
}

const openRef = (siteId: string, auditId: string, checkId: string): OpenAlertRef => ({
  dedupKey: newBlockingIssueKey({ siteId, auditId, checkId }),
  kind: "new_blocking_issue",
  subject: checkId,
  detail: {},
  ruleId: null,
});

describe("evaluateAuditAlerts", () => {
  it("un nouveau contrôle en erreur : une alerte avec les pages touchées (triées, 10 au plus)", async () => {
    const site = await seedSite(t);
    const pages = Array.from({ length: 12 }, (_, i) => u(`p${String(i).padStart(2, "0")}`));
    await makeAudit(site.id, 10, { pages });
    const last = await makeAudit(site.id, 1, { pages, issues: pages.map((p) => ["page-http-4xx", p] as [string, string]).concat([["e-autre", u("p00")], ["w-avert", u("p01")]]) });
    const r = await audit.evaluateAuditAlerts(input(site.id));
    expect(r.keepKeys).toEqual([]);
    const c = r.candidates.find((x) => x.subject === "page-http-4xx")!;
    expect(c).toBeDefined();
    expect(r.candidates.map((x) => x.subject).sort()).toEqual(["e-autre", "page-http-4xx"]);
    expect(c.dedupKey).toBe(newBlockingIssueKey({ siteId: site.id, auditId: last.id, checkId: "page-http-4xx" }));
    expect(c.kind).toBe("new_blocking_issue");
    expect(c.title).toBe("Nouveau problème bloquant : Pages en erreur 4xx (12 pages touchées)");
    expect(c.detail.items).toHaveLength(10);
    expect(c.detail.items?.[0]).toEqual({ label: u("p00") });
    expect(c.detail.note).toBe("12 pages touchées");
    expect(c.severity).toBe("warning");
    const other = r.candidates.find((x) => x.subject === "e-autre")!;
    expect(other.title).toContain("e-autre");
    expect(other.title).toContain("1 page touchée");
  });

  it("score en baisse : gravité critique", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a")], over: { healthScore: 90 } });
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-5xx", u("a")]], over: { healthScore: 70 } });
    const r = await audit.evaluateAuditAlerts(input(site.id));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].severity).toBe("critical");
  });

  it("idempotent : même entrée, mêmes clés", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a")] });
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a")]] });
    const a = await audit.evaluateAuditAlerts(input(site.id));
    const b = await audit.evaluateAuditAlerts(input(site.id));
    expect(b).toEqual(a);
  });

  it("contrôle corrigé non gardé, contrôle toujours présent gardé (alertes d'un autre audit)", async () => {
    const site = await seedSite(t);
    const first = await makeAudit(site.id, 20, { pages: [u("a"), u("b")] });
    const second = await makeAudit(site.id, 10, { pages: [u("a"), u("b")], issues: [["page-http-4xx", u("a")], ["page-http-5xx", u("b")]] });
    // Dernier audit : le 4xx persiste, le 5xx est corrigé, un nouveau contrôle apparaît.
    const last = await makeAudit(site.id, 1, { pages: [u("a"), u("b")], issues: [["page-http-4xx", u("a")], ["page-no-response", u("b")]] });
    const open = [openRef(site.id, second.id, "page-http-4xx"), openRef(site.id, second.id, "page-http-5xx"), openRef(site.id, first.id, "contrôle-absent")];
    const r = await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open }));
    expect(r.candidates.map((c) => c.subject)).toEqual(["page-no-response"]);
    expect(r.candidates[0].dedupKey).toBe(newBlockingIssueKey({ siteId: site.id, auditId: last.id, checkId: "page-no-response" }));
    expect(r.keepKeys).toEqual([open[0].dedupKey]);
  });

  it("un problème de site (sans page) nouveau : alerte sans adresses", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a")] });
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["cert-expired", null]] });
    const r = await audit.evaluateAuditAlerts(input(site.id));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].subject).toBe("cert-expired");
    expect(r.candidates[0].detail.items).toEqual([]);
    expect(r.candidates[0].detail.note).toBe("Problème touchant l'ensemble du site.");
  });

  it("un seul audit, aucun audit, audit purgé : rien", async () => {
    const site = await seedSite(t);
    expect(await audit.evaluateAuditAlerts(input(site.id))).toEqual(EMPTY_EVALUATION);
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a")]] });
    const open = [openRef(site.id, "x", "page-http-4xx")];
    expect(await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open }))).toEqual(EMPTY_EVALUATION);

    const site2 = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com" });
    await makeAudit(site2.id, 10, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    await makeAudit(site2.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a")]] });
    expect(await audit.evaluateAuditAlerts(input(site2.id))).toEqual(EMPTY_EVALUATION);
  });

  it("aucun audit terminé : la donnée manque, les alertes ouvertes sont gardées ; un audit unique ou purgé les résout", async () => {
    const site = await seedSite(t);
    const open = [openRef(site.id, "ancien", "page-http-4xx")];
    // Aucun audit du tout.
    expect(await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open }))).toEqual({ candidates: [], keepKeys: [open[0].dedupKey] });
    // Un audit non terminé ne change rien : toujours aucune donnée exploitable.
    await seedAudit(t, site.id, { status: "FAILED", startedAt: ago(1) });
    expect((await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open }))).keepKeys).toEqual([open[0].dedupKey]);
    // Un seul audit terminé : résolu comme prévu.
    await makeAudit(site.id, 1, { pages: [u("a")] });
    expect(await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open }))).toEqual(EMPTY_EVALUATION);
  });

  it("alertes éteintes (général ou interrupteur) : aucun candidat ni clé gardée", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a")] });
    const last = await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a")]] });
    const open = [openRef(site.id, last.id, "page-http-4xx")];
    const off1 = await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open, settings: { ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false } }));
    const off2 = await audit.evaluateAuditAlerts(input(site.id, { openAlerts: open, settings: { ...DEFAULT_SITE_ALERT_SETTINGS, newBlockingIssue: false } }));
    expect(off1).toEqual(EMPTY_EVALUATION);
    expect(off2).toEqual(EMPTY_EVALUATION);
  });
});

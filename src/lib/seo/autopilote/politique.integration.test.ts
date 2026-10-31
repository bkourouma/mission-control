import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOPILOT_POLICY_DEFAULTS } from "./types";

/** Politique d'autonomie contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let p: typeof import("./politique");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-politique-"));
  const url = toUrl(join(dir, "politique.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  p = await import("./politique");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com", extra: { umamiWebsiteId?: string; archivedAt?: Date } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

async function linkRepo(siteKey: string, fullName = `acme/${siteKey}`) {
  const project = await db.prisma.project.create({ data: { name: `P ${fullName}` } });
  return db.prisma.projectRepo.create({ data: { projectId: project.id, fullName, siteId: siteKey } });
}

const T0 = new Date("2026-10-31T10:00:00.000Z");

describe("défauts de la table AutopilotPolicy", () => {
  it("une ligne minimale vaut AUTOPILOT_POLICY_DEFAULTS", async () => {
    await db.prisma.$executeRawUnsafe(`INSERT INTO "AutopilotPolicy" (id, updatedAt) VALUES ('default', '2026-10-31T00:00:00.000+00:00')`);
    const g = await p.loadGlobalPolicy();
    const { currentAuthMode, authSwitchedAt, updatedBy, updatedAt, ...valeurs } = g;
    expect(valeurs).toEqual(AUTOPILOT_POLICY_DEFAULTS);
    expect(currentAuthMode).toBeNull();
    expect(authSwitchedAt).toBeNull();
    expect(updatedBy).toBeNull();
    expect(updatedAt).toBeInstanceOf(Date);
  });
});

describe("politique globale", () => {
  it("sans ligne : valeurs par défaut, et rien n'est écrit", async () => {
    const g = await p.loadGlobalPolicy();
    const { currentAuthMode, authSwitchedAt, updatedBy, updatedAt, ...valeurs } = g;
    expect(valeurs).toEqual(AUTOPILOT_POLICY_DEFAULTS);
    expect([currentAuthMode, authSwitchedAt, updatedBy, updatedAt]).toEqual([null, null, null, null]);
    expect(await db.prisma.autopilotPolicy.count()).toBe(0);
  });

  it("enregistre un patch partiel, garde le reste et renseigne updatedBy", async () => {
    const g = await p.saveGlobalPolicy({ maxMergesPerDay: 1, autoApprovePriorities: ["HIGH"], protectedPaths: ["x/**"] }, "USER");
    expect(g).toMatchObject({ maxMergesPerDay: 1, autoApprovePriorities: ["HIGH"], protectedPaths: ["x/**"], maxOpenPrs: 5, updatedBy: "USER" });
    const g2 = await p.saveGlobalPolicy({ mergeEnabled: false }, "SYSTEM");
    expect(g2).toMatchObject({ maxMergesPerDay: 1, mergeEnabled: false, updatedBy: "SYSTEM" });
    expect(await db.prisma.autopilotPolicy.count()).toBe(1);
    expect(await p.loadGlobalPolicy()).toEqual(g2);
  });

  it("un patch invalide lève PolitiqueInvalide avec le premier message en français, sans rien écrire", async () => {
    await expect(p.saveGlobalPolicy({ maxOpenPrs: 99 }, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    await expect(p.saveGlobalPolicy({ maxOpenPrs: 99 }, "USER")).rejects.toThrow("Propositions ouvertes : 30 au maximum.");
    await expect(p.saveGlobalPolicy({ autoApproveKinds: ["EXTERNAL_MANUAL"] }, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    await expect(p.saveGlobalPolicy({ inconnu: 1 } as never, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    expect(await db.prisma.autopilotPolicy.count()).toBe(0);
  });

  it("tolère des listes illisibles ou inconnues en base : retombe sur le défaut du champ", async () => {
    await db.prisma.autopilotPolicy.create({
      data: { id: "default", autoApproveKinds: "pas du json", autoApproveSources: '["AUDIT","INCONNU"]', autoApprovePriorities: '{"a":1}', autoApproveEfforts: '["SMALL"]', protectedPaths: "[1,2]", authMode: "BIZARRE" },
    });
    const g = await p.loadGlobalPolicy();
    expect(g.autoApproveKinds).toEqual(AUTOPILOT_POLICY_DEFAULTS.autoApproveKinds);
    expect(g.autoApproveSources).toEqual(AUTOPILOT_POLICY_DEFAULTS.autoApproveSources);
    expect(g.autoApprovePriorities).toEqual(AUTOPILOT_POLICY_DEFAULTS.autoApprovePriorities);
    expect(g.autoApproveEfforts).toEqual(["SMALL"]);
    expect(g.protectedPaths).toEqual([]);
    expect(g.authMode).toBe("API_THEN_SUBSCRIPTION");
  });
});

describe("surcharge par site", () => {
  it("aucune ligne : null", async () => {
    const s = await mkSite();
    expect(await p.loadSiteOverride(s.id)).toBeNull();
  });

  it("enregistre, remet « hérite » avec null et sérialise les listes", async () => {
    const s = await mkSite();
    const o = await p.saveSiteOverride(s.id, { maxOpenPrs: 2, keyPages: ["/tarifs"], autoApproveEfforts: ["SMALL"], deployWorkflow: "deploy.yml" }, "USER");
    expect(o).toMatchObject({ siteId: s.id, maxOpenPrs: 2, keyPages: ["/tarifs"], autoApproveEfforts: ["SMALL"], deployWorkflow: "deploy.yml", enabled: null, updatedBy: "USER" });
    const o2 = await p.saveSiteOverride(s.id, { maxOpenPrs: null, keyPages: null, enabled: false }, "USER");
    expect(o2).toMatchObject({ maxOpenPrs: null, keyPages: null, enabled: false, autoApproveEfforts: ["SMALL"], deployWorkflow: "deploy.yml" });
    expect(await db.prisma.autopilotSitePolicy.count()).toBe(1);
  });

  it("pages clés : une adresse d'un autre hôte que le site est refusée en français, celle du site (www) est acceptée", async () => {
    const s = await mkSite("exemple.com");
    await expect(p.saveSiteOverride(s.id, { keyPages: ["/", "https://autre.com/page"] }, "USER")).rejects.toThrow(/n'appartient pas au site \(exemple\.com\)/);
    expect(await db.prisma.autopilotSitePolicy.count()).toBe(0);
    const o = await p.saveSiteOverride(s.id, { keyPages: ["/tarifs", "https://www.Exemple.com/contact"] }, "USER");
    expect(o.keyPages).toEqual(["/tarifs", "https://www.Exemple.com/contact"]);
  });

  it("site inexistant ou patch invalide : PolitiqueInvalide", async () => {
    await expect(p.saveSiteOverride("absent", { enabled: false }, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    const s = await mkSite();
    await expect(p.saveSiteOverride(s.id, { protectedPaths: ["../x"] }, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    await expect(p.saveSiteOverride(s.id, { autoApproveKinds: ["EXTERNAL_MANUAL"] }, "USER")).rejects.toThrow(p.PolitiqueInvalide);
    expect(await db.prisma.autopilotSitePolicy.count()).toBe(0);
  });

  it("tolère une liste illisible en base : le champ redevient « hérite »", async () => {
    const s = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: s.id, autoApproveKinds: "{", keyPages: '["/a"]', protectedPaths: '[1]' } });
    const o = await p.loadSiteOverride(s.id);
    expect(o).toMatchObject({ autoApproveKinds: null, keyPages: ["/a"], protectedPaths: null });
  });
});

describe("politique effective", () => {
  it("site introuvable : PolitiqueInvalide", async () => {
    await expect(p.loadEffectivePolicy("absent")).rejects.toThrow(p.PolitiqueInvalide);
  });

  it("dépôt relié par l'identifiant du site", async () => {
    const s = await mkSite();
    expect(await p.loadEffectivePolicy(s.id)).toMatchObject({ repoLinked: false, active: false, inactiveReason: "REPO_NOT_LINKED" });
    await linkRepo(s.id);
    expect(await p.loadEffectivePolicy(s.id)).toMatchObject({ repoLinked: true, active: true, inactiveReason: null, mergeActive: true });
  });

  it("dépôt relié par l'identifiant Umami quand le site en a un (et pas par l'identifiant du site)", async () => {
    const s = await mkSite("umami.com", { umamiWebsiteId: "umami-1" });
    await linkRepo(s.id, "acme/par-id-site");
    expect((await p.loadEffectivePolicy(s.id)).repoLinked).toBe(false);
    await linkRepo("umami-1", "acme/par-umami");
    expect((await p.loadEffectivePolicy(s.id)).repoLinked).toBe(true);
  });

  it("applique la surcharge et la politique globale", async () => {
    const s = await mkSite();
    await linkRepo(s.id);
    await p.saveGlobalPolicy({ enabled: false }, "USER");
    expect((await p.loadEffectivePolicy(s.id)).inactiveReason).toBe("KILL_SWITCH");
    await p.saveGlobalPolicy({ enabled: true, protectedPaths: ["g/**"] }, "USER");
    await p.saveSiteOverride(s.id, { monthlyBudgetUsd: 12, protectedPaths: ["s/**"], keyPages: ["/a"] }, "USER");
    const e = await p.loadEffectivePolicy(s.id);
    expect(e).toMatchObject({ siteMonthlyBudgetUsd: 12, keyPages: ["/", "/a"], active: true });
    expect(e.protectedPaths.slice(-2)).toEqual(["g/**", "s/**"]);
  });

  it("listEffectivePolicies : sites non archivés, nombre de requêtes fixe", async () => {
    const sites = [];
    for (let i = 0; i < 6; i++) sites.push(await mkSite(`s${i}.com`, i === 5 ? { archivedAt: T0 } : {}));
    await linkRepo(sites[0]!.id);
    await linkRepo(sites[1]!.id);
    await p.saveSiteOverride(sites[1]!.id, { enabled: false }, "USER");

    const spies = [
      vi.spyOn(db.prisma.site, "findMany"),
      vi.spyOn(db.prisma.site, "findUnique"),
      vi.spyOn(db.prisma.projectRepo, "findMany"),
      vi.spyOn(db.prisma.projectRepo, "count"),
      vi.spyOn(db.prisma.autopilotSitePolicy, "findMany"),
      vi.spyOn(db.prisma.autopilotSitePolicy, "findUnique"),
      vi.spyOn(db.prisma.autopilotPolicy, "findUnique"),
    ];
    const liste = await p.listEffectivePolicies();
    expect(liste.map((e) => e.siteId).sort()).toEqual(sites.slice(0, 5).map((s) => s.id).sort());
    const par = new Map(liste.map((e) => [e.siteId, e]));
    expect(par.get(sites[0]!.id)).toMatchObject({ active: true });
    expect(par.get(sites[1]!.id)).toMatchObject({ active: false, inactiveReason: "SITE_DISABLED" });
    expect(par.get(sites[2]!.id)).toMatchObject({ active: false, inactiveReason: "REPO_NOT_LINKED" });
    // Pas de N+1 : une requête par table, jamais une par site.
    expect(spies.reduce((n, s) => n + s.mock.calls.length, 0)).toBe(4);
    expect(spies[1]!.mock.calls).toHaveLength(0);
    expect(spies[3]!.mock.calls).toHaveLength(0);
    spies.forEach((s) => s.mockRestore());
  });
});

describe("suspension des fusions", () => {
  it("suspend (masqué et borné), idempotent, puis reprend", async () => {
    const s = await mkSite();
    const raison = `déploiement malade, GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 ${"x".repeat(400)}`;
    const o = await p.pauseSite(s.id, raison, T0);
    expect(o.pausedAt).toEqual(T0);
    expect(o.pauseReason!.length).toBeLessThanOrEqual(300);
    expect(o.pauseReason).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");

    const encore = await p.pauseSite(s.id, "autre motif", new Date(T0.getTime() + 3_600_000));
    expect(encore.pausedAt).toEqual(T0);
    expect(encore.pauseReason).toBe(o.pauseReason);

    expect((await p.loadEffectivePolicy(s.id)).paused).toBe(true);
    const repris = await p.resumeSite(s.id);
    expect(repris).toMatchObject({ pausedAt: null, pauseReason: null });
    expect((await p.loadEffectivePolicy(s.id)).paused).toBe(false);
  });

  it("garde les autres réglages du site, et resumeSite sans surcharge ne crée rien", async () => {
    const s = await mkSite();
    expect(await p.resumeSite(s.id)).toBeNull();
    expect(await db.prisma.autopilotSitePolicy.count()).toBe(0);
    await p.saveSiteOverride(s.id, { maxOpenPrs: 3 }, "USER");
    await p.pauseSite(s.id, "motif", T0);
    await p.resumeSite(s.id);
    expect((await p.loadSiteOverride(s.id))!.maxOpenPrs).toBe(3);
  });

  it("site inexistant : PolitiqueInvalide", async () => {
    await expect(p.pauseSite("absent", "x")).rejects.toThrow(p.PolitiqueInvalide);
  });
});

describe("recordAuthSwitch", () => {
  it("n'écrit que si le mode change", async () => {
    expect(await p.recordAuthSwitch("API", T0)).toBe(true);
    let g = await p.loadGlobalPolicy();
    expect(g).toMatchObject({ currentAuthMode: "API", authSwitchedAt: T0 });
    expect(await p.recordAuthSwitch("API", new Date(T0.getTime() + 1000))).toBe(false);
    g = await p.loadGlobalPolicy();
    expect(g.authSwitchedAt).toEqual(T0);
    const T1 = new Date(T0.getTime() + 86_400_000);
    expect(await p.recordAuthSwitch("SUBSCRIPTION", T1)).toBe(true);
    expect(await p.loadGlobalPolicy()).toMatchObject({ currentAuthMode: "SUBSCRIPTION", authSwitchedAt: T1 });
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SeoReport } from "@/lib/seo";
import { seoReportSchema } from "@/lib/seo";

/**
 * Pilote automatique SEO : logique pure (délais, choix des recommandations) puis passages du worker
 * contre une VRAIE base SQLite temporaire — analyses lancées à intervalle, recommandations confiées une fois, plafonds respectés.
 */

let dir: string;
let ap: typeof import("@/lib/seo-autopilot");
let audits: typeof import("@/lib/seo-audits");
let db: typeof import("@/lib/db");

const SITE = { id: "site-1", name: "Exemple", domain: "exemple.com" };
const REPO = "bkourouma/exemple_web";
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 12, 12);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilot-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ap = await import("@/lib/seo-autopilot");
  audits = await import("@/lib/seo-audits");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const rec = (title: string, priority: "high" | "medium" | "low", effort: "small" | "medium" | "large" | null = "small") => ({ title, action: "rewrite", priority, details: `Détails de ${title}`, keywords: [], page: null, effort });
const report = (pages: ReturnType<typeof rec>[], site: ReturnType<typeof rec>[] = []): SeoReport =>
  seoReportSchema.parse({ summary: "Résumé", pages: [{ url: "https://exemple.com/a", diagnosis: "d", keywords: [], recommendations: pages }], site: { diagnosis: "s", recommendations: site }, competitors: [] });
const ctx = { domain: "exemple.com", auditUrl: "https://dash.test/runs/1", date: "2026-10-12" };

describe("logique pure", () => {
  it("une analyse est due sans précédent, ou après l'intervalle", () => {
    expect(ap.isDue(null, 7, T0)).toBe(true);
    expect(ap.isDue(new Date(T0 - 6 * DAY), 7, T0)).toBe(false);
    expect(ap.isDue(new Date(T0 - 7 * DAY), 7, T0)).toBe(true);
  });

  it("le mois se compte à partir du 1er (UTC)", () => {
    expect(ap.monthStart(T0).toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });

  it("choisit les hautes puis moyennes, petites d'abord, sans basse ni gros chantier ni doublon", () => {
    const r = report([rec("Moyenne grosse", "medium", "large"), rec("Moyenne petite", "medium", "small"), rec("Basse", "low"), rec("Haute moyenne", "high", "medium"), rec("Haute petite", "high", "small"), rec("Déjà faite", "high", "small")], [rec("Site moyenne", "medium", null)]);
    const picks = ap.pickRecommendations(r, { ...ctx, limit: 10, alreadyTitles: new Set(["seo : déjà faite"]) });
    expect(picks.map((p) => p.rec.title)).toEqual(["Haute petite", "Haute moyenne", "Moyenne petite", "Site moyenne"]);
    expect(ap.pickRecommendations(r, { ...ctx, limit: 2, alreadyTitles: new Set() })).toHaveLength(2);
  });

  it("ajoute les garde-fous à chaque issue", () => {
    const [p] = ap.pickRecommendations(report([rec("Réécrire le H1", "high")]), { ...ctx, limit: 1, alreadyTitles: new Set() });
    expect(p.title).toBe("SEO : Réécrire le H1");
    expect(p.body).toContain("Détails de Réécrire le H1");
    expect(p.body).toContain("Ne modifie ni prix");
    expect(p.body).toContain("N'invente aucun fait");
  });
});

describe("passages du worker", () => {
  let projectId: string;
  let launches = 0;
  let siteList: (typeof SITE)[] | null = [SITE];

  const web = (async (url: string) => {
    const { pathname } = new URL(url);
    if (pathname === "/") return new Response("<html><head><title>Accueil</title></head><body><h1>Bienvenue</h1></body></html>", { status: 200, headers: { "content-type": "text/html" } });
    return new Response("introuvable", { status: 404 });
  }) as unknown as typeof fetch;

  const tick = (now: number) =>
    ap.autopilotTick({
      now,
      sites: async () => siteList,
      launchAudit: async (site) => {
        launches++;
        return audits.createAudit(null, site, "30d", web, now);
      },
      runUrl: (id) => `https://dash.test/runs/${id}`,
    });

  /** Termine l'analyse en attente avec un rapport (comme le relais le ferait). */
  const finishAudit = async (id: string, r: SeoReport, costUsd = 1) =>
    db.prisma.claudeRun.update({ where: { id }, data: { status: "SUCCESS", report: JSON.stringify(r), costUsd, finishedAt: new Date() } });

  const issues = () => db.prisma.claudeRun.findMany({ where: { kind: "ISSUE" }, orderBy: { createdAt: "asc" } });

  beforeAll(async () => {
    const p = await db.prisma.project.create({ data: { name: "Exemple", repos: { create: [{ fullName: REPO }] } } });
    projectId = p.id;
  });

  it("refuse d'activer un site sans dépôt, l'active une fois relié", async () => {
    await expect(ap.saveAutopilot(SITE, { enabled: true })).rejects.toMatchObject({ status: 400 });
    expect((await ap.getAutopilot(SITE.id, T0)).enabled).toBe(false);
    await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: SITE.id } });
    const dto = await ap.saveAutopilot(SITE, { enabled: true }, T0);
    expect(dto).toMatchObject({ enabled: true, intervalDays: 3, maxPerAnalysis: 3, maxOpenPrs: 5, monthlyBudgetUsd: 15, repo: REPO, lastRunAt: null });
    expect(dto.nextRunAt).toBe(new Date(T0).toISOString());
  });

  it("lance une analyse automatique due, une seule, puis attend l'intervalle", async () => {
    const r1 = await tick(T0);
    expect(r1.launched).toEqual(["exemple.com"]);
    const run = await db.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT" } });
    expect(run).toMatchObject({ auto: true, siteId: SITE.id, autoDelegatedAt: null });
    const dto = await ap.getAutopilot(SITE.id, T0);
    expect(dto.lastRunAt).toBe(new Date(T0).toISOString());
    expect(dto.nextRunAt).toBe(new Date(T0 + 3 * DAY).toISOString());

    await tick(T0 + DAY);
    expect(launches).toBe(1);
  });

  it("confie les meilleures recommandations de l'analyse terminée (plafond par analyse), une seule fois", async () => {
    const audit = await db.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT" } });
    await finishAudit(audit.id, report([rec("Haute A", "high"), rec("Haute B", "high"), rec("Moyenne C", "medium"), rec("Basse D", "low")]));
    const r = await tick(T0 + DAY);
    expect(r.delegated).toBe(3);
    const created = await issues();
    expect(created.map((i) => i.title)).toEqual(["SEO : Haute A", "SEO : Haute B", "SEO : Moyenne C"]);
    expect(created.every((i) => i.auto && i.auditId === audit.id && i.repo === REPO && i.projectId === projectId && i.status === "QUEUED")).toBe(true);
    expect(created[0].body).toContain("Garde-fous");
    expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: audit.id } })).autoDelegatedAt).not.toBeNull();
    expect((await ap.getAutopilot(SITE.id, T0)).lastNote).toMatch(/3 recommandation\(s\) confiée\(s\)/);

    expect((await tick(T0 + 2 * DAY)).delegated).toBe(0);
    expect(await issues()).toHaveLength(3);
  });

  it("ne rouvre pas une recommandation déjà confiée à l'analyse suivante", async () => {
    await tick(T0 + 8 * DAY);
    expect(launches).toBe(2);
    const audit = await db.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT", autoDelegatedAt: null } });
    await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { openPrs: 1 } });
    await finishAudit(audit.id, report([rec("Haute A", "high"), rec("Haute E", "high")]));
    await tick(T0 + 8 * DAY);
    expect((await issues()).map((i) => i.title)).toEqual(["SEO : Haute A", "SEO : Haute B", "SEO : Moyenne C", "SEO : Haute E"]);
  });

  it("n'ouvre rien de plus quand le dépôt a déjà trop de PR ouvertes", async () => {
    await tick(T0 + 16 * DAY);
    const audit = await db.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT", autoDelegatedAt: null } });
    await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { openPrs: 5 } });
    await finishAudit(audit.id, report([rec("Haute F", "high")]));
    const r = await tick(T0 + 16 * DAY);
    expect(r.delegated).toBe(0);
    expect(await issues()).toHaveLength(4);
    expect((await ap.getAutopilot(SITE.id, T0)).lastNote).toMatch(/5 pull request\(s\) déjà ouverte\(s\)/);
  });

  it("n'agit pas sur une analyse lancée à la main, ni sur un site en pause ou disparu", async () => {
    await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { openPrs: 0 } });
    const manual = await audits.createAudit(null, SITE, "30d", web, T0 + 17 * DAY);
    await finishAudit(manual.id, report([rec("Haute manuelle", "high")]));
    await tick(T0 + 17 * DAY);
    expect((await issues()).some((i) => i.title.includes("manuelle"))).toBe(false);

    await ap.saveAutopilot(SITE, { enabled: false }, T0);
    const before = launches;
    await tick(T0 + 60 * DAY);
    expect(launches).toBe(before);
    expect((await ap.getAutopilot(SITE.id, T0)).lastNote).toBe("En pause.");

    await ap.saveAutopilot(SITE, { enabled: true }, T0);
    // Umami injoignable (liste nulle) et site absent de la table Site : saut silencieux, aucune note « introuvable ».
    siteList = null;
    await tick(T0 + 60 * DAY);
    expect(launches).toBe(before);
    expect((await ap.getAutopilot(SITE.id, T0)).lastNote).not.toMatch(/introuvable/);
    // Liste Umami obtenue mais sans ce site, et absent de la table Site : « introuvable ».
    siteList = [];
    await tick(T0 + 60 * DAY);
    expect(launches).toBe(before);
    expect((await ap.getAutopilot(SITE.id, T0)).lastNote).toMatch(/site introuvable \(supprimé ou absent d'Umami\)/);
  });

  it("respecte le budget du mois : plus d'analyse automatique quand il est atteint", async () => {
    siteList = [SITE];
    const now = T0 + 90 * DAY;
    const month = ap.monthStart(now);
    await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: SITE.id, siteDomain: SITE.domain, title: "dépense", auto: true, costUsd: 16, status: "SUCCESS", createdAt: new Date(month.getTime() + DAY), autoDelegatedAt: new Date() } });
    const before = launches;
    const r = await tick(now);
    expect(r.launched).toEqual([]);
    expect(launches).toBe(before);
    expect((await ap.getAutopilot(SITE.id, now)).lastNote).toMatch(/budget du mois atteint/);
    await ap.saveAutopilot(SITE, { monthlyBudgetUsd: 50 }, now);
    expect((await tick(now)).launched).toEqual(["exemple.com"]);
  });

  describe("sources de sites (table Site et Umami)", () => {
    let soloId: string;
    const SOLO_DOMAIN = "solo.example";

    const tickWith = async (now: number, sites?: () => Promise<(typeof SITE)[] | null>) => {
      const launched: string[] = [];
      const r = await ap.autopilotTick({
        now,
        ...(sites ? { sites } : {}),
        launchAudit: async (s) => {
          launched.push(s.id);
          return audits.createAudit(null, s, "30d", web, now);
        },
        runUrl: (id) => `https://dash.test/runs/${id}`,
      });
      return { r, launched };
    };
    const reset = async () => {
      await db.prisma.seoAutopilot.update({ where: { siteId: soloId }, data: { lastRunAt: null } });
      await db.prisma.claudeRun.deleteMany();
    };

    beforeAll(async () => {
      await db.prisma.claudeRun.deleteMany();
      await db.prisma.seoAutopilot.deleteMany();
      await db.prisma.site.deleteMany();
      const s = await db.prisma.site.create({ data: { name: "Solo", domain: SOLO_DOMAIN, scopeValue: SOLO_DOMAIN } });
      soloId = s.id;
      await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: soloId } });
      await db.prisma.seoAutopilot.create({ data: { siteId: soloId, siteDomain: SOLO_DOMAIN, enabled: true } });
    });

    it("un site sans Umami est éligible et lancé (sites() absent : table Site)", async () => {
      const { r, launched } = await tickWith(T0 + 200 * DAY);
      expect(r.launched).toEqual([SOLO_DOMAIN]);
      expect(launched).toEqual([soloId]);
      expect(await db.prisma.claudeRun.count({ where: { kind: "SEO_AUDIT", siteId: soloId, auto: true } })).toBe(1);
    });

    it("sites() null : la table Site suffit", async () => {
      await reset();
      expect((await tickWith(T0 + 210 * DAY, async () => null)).r.launched).toEqual([SOLO_DOMAIN]);
    });

    it("sites() qui lève : la table Site suffit", async () => {
      await reset();
      const { r } = await tickWith(T0 + 220 * DAY, async () => {
        throw new Error("Umami injoignable");
      });
      expect(r.launched).toEqual([SOLO_DOMAIN]);
    });

    it("un site archivé est ignoré", async () => {
      await reset();
      await db.prisma.site.update({ where: { id: soloId }, data: { archivedAt: new Date() } });
      const { r, launched } = await tickWith(T0 + 230 * DAY);
      expect(r.launched).toEqual([]);
      expect(launched).toEqual([]);
      expect((await ap.getAutopilot(soloId, T0)).lastNote).toMatch(/site archivé/);
      await db.prisma.site.update({ where: { id: soloId }, data: { archivedAt: null } });
    });

    it("un site Umami lié à la table Site n'est pas compté deux fois (clé = umamiWebsiteId)", async () => {
      await db.prisma.claudeRun.deleteMany();
      await db.prisma.seoAutopilot.deleteMany();
      await db.prisma.site.update({ where: { id: soloId }, data: { umamiWebsiteId: "umami-solo" } });
      await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: "umami-solo" } });
      await db.prisma.seoAutopilot.create({ data: { siteId: "umami-solo", siteDomain: SOLO_DOMAIN, enabled: true } });
      const { r, launched } = await tickWith(T0 + 240 * DAY, async () => [{ id: "umami-solo", name: "Solo (Umami)", domain: SOLO_DOMAIN }]);
      expect(launched).toEqual(["umami-solo"]);
      expect(r.launched).toEqual([SOLO_DOMAIN]);
    });

    it("un site Umami listé garde le nom et le domaine d'Umami (la table Site n'ajoute que les sites sans Umami)", async () => {
      await db.prisma.claudeRun.deleteMany();
      await db.prisma.seoAutopilot.deleteMany();
      await db.prisma.site.update({ where: { id: soloId }, data: { umamiWebsiteId: "umami-solo" } });
      await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: "umami-solo" } });
      await db.prisma.seoAutopilot.create({ data: { siteId: "umami-solo", siteDomain: SOLO_DOMAIN, enabled: true } });
      const seen: { name: string; domain: string }[] = [];
      const r = await ap.autopilotTick({
        now: T0 + 243 * DAY,
        sites: async () => [{ id: "umami-solo", name: "Nom Umami", domain: "domaine-umami.example" }],
        launchAudit: async (s) => {
          seen.push({ name: s.name, domain: s.domain });
          return audits.createAudit(null, s, "30d", web, T0 + 243 * DAY);
        },
        runUrl: (id) => `https://dash.test/runs/${id}`,
      });
      expect(r.launched).toEqual(["domaine-umami.example"]);
      expect(seen).toEqual([{ name: "Nom Umami", domain: "domaine-umami.example" }]);
    });

    // Décision : l'archivage vaut arrêt du suivi, même si Umami liste encore le site.
    it("un site archivé n'est pas lancé même s'il figure encore dans Umami", async () => {
      await db.prisma.claudeRun.deleteMany();
      await db.prisma.seoAutopilot.deleteMany();
      await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: "umami-solo" } });
      await db.prisma.seoAutopilot.create({ data: { siteId: "umami-solo", siteDomain: SOLO_DOMAIN, enabled: true } });
      await db.prisma.site.update({ where: { id: soloId }, data: { archivedAt: new Date() } });
      const { launched } = await tickWith(T0 + 245 * DAY, async () => [{ id: "umami-solo", name: "Solo (Umami)", domain: SOLO_DOMAIN }]);
      expect(launched).toEqual([]);
      await db.prisma.site.update({ where: { id: soloId }, data: { archivedAt: null } });
    });

    it("un site Umami absent de la table Site reste visible", async () => {
      await db.prisma.claudeRun.deleteMany();
      await db.prisma.seoAutopilot.deleteMany();
      await db.prisma.projectRepo.update({ where: { fullName: REPO }, data: { siteId: "umami-seul" } });
      await db.prisma.seoAutopilot.create({ data: { siteId: "umami-seul", siteDomain: "seul.example", enabled: true } });
      const { launched } = await tickWith(T0 + 250 * DAY, async () => [{ id: "umami-seul", name: "Seul", domain: "seul.example" }]);
      expect(launched).toEqual(["umami-seul"]);
    });
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur d'alertes contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./alertes");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-alertes-"));
  const url = toUrl(join(dir, "collecte.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  mod = await import("./alertes");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-01T08:00:00.000Z");
const T1 = new Date("2026-10-02T08:00:00.000Z");
const T2 = new Date("2026-10-03T08:00:00.000Z");

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ctxOf = (id: string, over: Partial<CollectContext> = {}, site: Partial<CollectSite> = {}): CollectContext => ({
  site: { id, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...site },
  now: T2,
  since: null,
  ...over,
});

let n = 0;
const mkAlert = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoAlert.create({
    data: {
      siteId,
      kind: "page_error",
      dedupKey: `seo:test:${siteId}:${++n}`,
      subject: "https://exemple.com/contact",
      title: "Alerte",
      severity: "warning",
      status: "OPEN",
      firstSeenAt: T0,
      lastSeenAt: T0,
      ...over,
    },
  });

describe("collecteAlertes", () => {
  it("cas nominal : champs, priorités, types d'action et tri", async () => {
    const site = await mkSite();
    const info = await mkAlert(site.id, { kind: "new_keywords", subject: "3 requêtes", title: "Nouveaux mots-clés", severity: "info" });
    const crit = await mkAlert(site.id, { kind: "page_error", title: "Page en erreur", severity: "critical", detail: JSON.stringify({ before: 200, after: 503 }) });
    const chute = await mkAlert(site.id, {
      kind: "position_drop",
      subject: "avocat paris",
      title: "Chute de position",
      status: "SEEN",
      detail: JSON.stringify({ before: 4, after: 12, unit: "place" }),
    });
    const trafic = await mkAlert(site.id, { kind: "traffic_drop", subject: "semaine 40", title: "Baisse du trafic", severity: "warning" });
    await mkAlert(site.id, { kind: "custom", subject: "avocat", title: "Règle", severity: "warning" });

    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.source).toBe("ALERT");
    expect(r.unchanged).toBe(false);
    expect(r.candidates).toHaveLength(5);
    expect(r.candidates[0].sourceRef).toBe(crit.id);
    expect(r.candidates[r.candidates.length - 1].sourceRef).toBe(info.id);
    expect(r.candidates.map((c) => c.priority)).toEqual(["HIGH", "MEDIUM", "MEDIUM", "MEDIUM", "LOW"]);

    const c = r.candidates.find((x) => x.sourceRef === crit.id)!;
    expect(c).toMatchObject({ siteId: site.id, source: "ALERT", title: "Page en erreur", pageUrl: "https://exemple.com/contact", kind: "CODE", rationale: "Avant : 200 ; après : 503" });
    expect(c.key).toMatch(/^seo:test:/);
    expect(c.detail).toContain("https://exemple.com/contact");

    const d = r.candidates.find((x) => x.sourceRef === chute.id)!;
    expect(d.kind).toBe("CODE"); // site sans WordPress
    expect(d.pageUrl).toBeNull();
    expect(d.rationale).toBe("Avant : 4 place ; après : 12 place");
    expect(d.detail).toContain("avocat paris");

    expect(r.candidates.find((x) => x.sourceRef === trafic.id)!.kind).toBe("EXTERNAL_MANUAL");
    expect(r.candidates.find((x) => x.sourceRef === info.id)!.rationale).toBe("");
    expect(r.candidates.filter((x) => x.kind === "EXTERNAL_MANUAL")).toHaveLength(2); // traffic_drop et custom
  });

  it("contentKind : brouillon WordPress quand le site a une connexion WordPress", async () => {
    const site = await mkSite();
    const a = await mkAlert(site.id, { kind: "leave_top10", subject: "mot", title: "Sortie" });
    const b = await mkAlert(site.id, { kind: "new_blocking_issue", subject: "page-http-4xx", title: "Problème" });
    const r = await mod.collecteAlertes(ctxOf(site.id, {}, { hasWordPress: true }));
    expect(r.candidates.find((x) => x.sourceRef === a.id)!.kind).toBe("WORDPRESS_DRAFT");
    expect(r.candidates.find((x) => x.sourceRef === b.id)!.kind).toBe("CODE");
  });

  it("ignore les alertes résolues, le récapitulatif et celles d'un autre site", async () => {
    const site = await mkSite();
    const autre = await mkSite("autre.com");
    await mkAlert(site.id, { status: "RESOLVED", resolvedAt: T1 });
    await mkAlert(site.id, { kind: "digest", title: "Récapitulatif" });
    await mkAlert(autre.id);
    const gardee = await mkAlert(site.id);
    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.candidates.map((c) => c.sourceRef)).toEqual([gardee.id]);
  });

  it("détail illisible : rationale vide, pas d'erreur", async () => {
    const site = await mkSite();
    await mkAlert(site.id, { detail: "{pas du json" });
    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].rationale).toBe("");
  });

  it("site sans alerte : aucune candidate", async () => {
    const site = await mkSite();
    expect(await mod.collecteAlertes(ctxOf(site.id))).toEqual({ source: "ALERT", unchanged: false, candidates: [] });
  });

  it("clés stables entre deux lectures et après une mise à jour de l'alerte", async () => {
    const site = await mkSite();
    const al = await mkAlert(site.id);
    const a = await mod.collecteAlertes(ctxOf(site.id));
    const b = await mod.collecteAlertes(ctxOf(site.id));
    expect(b.candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));
    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T2, status: "SEEN" } });
    const c = await mod.collecteAlertes(ctxOf(site.id));
    expect(c.candidates.map((x) => x.key)).toEqual(a.candidates.map((x) => x.key));
  });

  it("since : inchangé quand rien n'a bougé, relu après vue, nouveauté ou résolution", async () => {
    const site = await mkSite();
    const al = await mkAlert(site.id, { firstSeenAt: T0, lastSeenAt: T0 });
    const rien = await mod.collecteAlertes(ctxOf(site.id, { since: T1 }));
    expect(rien).toEqual({ source: "ALERT", unchanged: true, candidates: [] });

    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T2 } });
    expect((await mod.collecteAlertes(ctxOf(site.id, { since: T1 }))).unchanged).toBe(false);

    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T0, status: "RESOLVED", resolvedAt: T2 } });
    const resolue = await mod.collecteAlertes(ctxOf(site.id, { since: T1 }));
    expect(resolue.unchanged).toBe(false);
    expect(resolue.candidates).toEqual([]);

    await mkAlert(site.id, { firstSeenAt: T2, lastSeenAt: T0 });
    expect((await mod.collecteAlertes(ctxOf(site.id, { since: T1 }))).candidates).toHaveLength(1);
  });
});

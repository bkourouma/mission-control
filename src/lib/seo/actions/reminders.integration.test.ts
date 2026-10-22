import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Rappels d'échéance du plan d'actions contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let rem: typeof import("@/lib/seo/actions/reminders");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reminders-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  rem = await import("@/lib/seo/actions/reminders");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.alertLog.deleteMany();
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoSiteAlertSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

// Midi local : le jour courant vaut le 21 octobre 2026 quel que soit le fuseau du serveur.
const NOW = new Date(2026, 9, 21, 12, 0, 0);
const TODAY = "2026-10-21";
const TOMORROW = "2026-10-22";
const YESTERDAY = "2026-10-20";
const ctx = { now: NOW, appUrl: "https://mc.example.com/" };

const mkSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr", ...extra } });
const mkTask = (siteId: string, title: string, dueDate: string | null, over: Record<string, unknown> = {}) => db.prisma.seoTask.create({ data: { siteId, title, dueDate, ...over } });

describe("collectTaskReminders", () => {
  it("rappelle la veille et le retard avec les clés exactes, et ignore le reste", async () => {
    const site = await mkSite("Alpha");
    const soon = await mkTask(site.id, "Demain", TOMORROW);
    const late = await mkTask(site.id, "Hier", YESTERDAY, { status: "DOING" });
    await mkTask(site.id, "Ce jour", TODAY);
    await mkTask(site.id, "Dans trois jours", "2026-10-24");
    await mkTask(site.id, "Sans échéance", null);
    await mkTask(site.id, "Faite en retard", YESTERDAY, { status: "DONE", completedAt: NOW });
    await mkTask(site.id, "Faite demain", TOMORROW, { status: "DONE", completedAt: NOW });

    const alerts = await rem.collectTaskReminders(ctx);
    expect(alerts.map((a) => a.key)).toEqual([`seo:task_due_soon:${soon.id}:${TOMORROW}`, `seo:task_overdue:${late.id}:${YESTERDAY}`]);
    expect(alerts.every((a) => a.kind === "seo")).toBe(true);
    expect(alerts[1].text).toContain("« Hier » (Alpha), échéance 20/10/2026");
    expect(alerts[1].text).toContain(`https://mc.example.com/seo/${site.id}/actions`);
    expect(alerts[0].text).toContain("échéance demain");
  });

  it("donne les mêmes clés à deux appels successifs, un seul retard ensuite", async () => {
    const site = await mkSite("Alpha");
    const t = await mkTask(site.id, "Demain", TOMORROW);
    const first = (await rem.collectTaskReminders(ctx)).map((a) => a.key);
    const second = (await rem.collectTaskReminders({ ...ctx, now: new Date(2026, 9, 21, 18, 30) })).map((a) => a.key);
    expect(first).toEqual([`seo:task_due_soon:${t.id}:${TOMORROW}`]);
    expect(second).toEqual(first);
    // Le jour de l'échéance : aucun rappel. Les jours suivants : la même clé de retard.
    expect(await rem.collectTaskReminders({ ...ctx, now: new Date(2026, 9, 22, 12) })).toEqual([]);
    const l1 = (await rem.collectTaskReminders({ ...ctx, now: new Date(2026, 9, 23, 9) })).map((a) => a.key);
    const l2 = (await rem.collectTaskReminders({ ...ctx, now: new Date(2026, 9, 28, 9) })).map((a) => a.key);
    expect(l1).toEqual([`seo:task_overdue:${t.id}:${TOMORROW}`]);
    expect(l2).toEqual(l1);
  });

  it("exclut les sites archivés et ceux dont les alertes ou les rappels sont désactivés", async () => {
    const ok = await mkSite("Alpha");
    const archived = await mkSite("Archive", { archivedAt: new Date("2026-01-01") });
    const off = await mkSite("Eteint");
    const noReminders = await mkSite("Sansrappel");
    const withRow = await mkSite("Avecreglages");
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: off.id, enabled: false } });
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: noReminders.id, taskReminders: false } });
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: withRow.id, enabled: true, taskReminders: true } });
    for (const s of [ok, archived, off, noReminders, withRow]) await mkTask(s.id, `T-${s.name}`, YESTERDAY);

    const texts = (await rem.collectTaskReminders(ctx)).map((a) => a.text);
    expect(texts).toHaveLength(2);
    expect(texts.join("\n")).toContain("(Alpha)");
    expect(texts.join("\n")).toContain("(Avecreglages)");
  });

  it("plafonne à 10 rappels par site sans bloquer un autre site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await db.prisma.seoTask.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({ siteId: a.id, title: `a${i}`, dueDate: `2026-10-${String(15 + (i % 6))}` })),
    });
    const bt = await mkTask(b.id, "b", YESTERDAY);
    const alerts = await rem.collectTaskReminders(ctx);
    expect(alerts).toHaveLength(11);
    expect(alerts.some((x) => x.key.includes(bt.id))).toBe(true);
    expect(rem.MAX_REMINDERS_PER_SITE).toBe(10);
  });

  describe("priorité et plafond après exclusion des rappels déjà envoyés", () => {
    const logKey = (key: string, status: string) => db.prisma.alertLog.create({ data: { dedupKey: key, kind: "seo", text: "x", status } });
    const overdueKey = (id: string, due: string) => `seo:task_overdue:${id}:${due}`;

    it("la veille passe avant les retards, même avec le plafond", async () => {
      const site = await mkSite("Alpha");
      const late = [];
      for (let i = 0; i < 12; i++) late.push(await mkTask(site.id, `r${i}`, "2026-10-15"));
      const soon = await mkTask(site.id, "Demain", TOMORROW);
      const alerts = await rem.collectTaskReminders(ctx);
      expect(alerts).toHaveLength(10);
      expect(alerts[0].key).toBe(`seo:task_due_soon:${soon.id}:${TOMORROW}`);
      expect(alerts.slice(1).every((a) => a.key.startsWith("seo:task_overdue:"))).toBe(true);
    });

    it("les retards sont triés par échéance croissante après la veille", async () => {
      const site = await mkSite("Alpha");
      const recent = await mkTask(site.id, "Récent", YESTERDAY);
      const older = await mkTask(site.id, "Ancien", "2026-10-16");
      const soon = await mkTask(site.id, "Demain", TOMORROW);
      const keys = (await rem.collectTaskReminders(ctx)).map((a) => a.key);
      expect(keys).toEqual([`seo:task_due_soon:${soon.id}:${TOMORROW}`, overdueKey(older.id, "2026-10-16"), overdueKey(recent.id, YESTERDAY)]);
    });

    it("10 retards déjà envoyés n'empêchent ni un onzième retard ni une veille", async () => {
      const site = await mkSite("Alpha");
      for (let i = 0; i < 10; i++) {
        const t = await mkTask(site.id, `sent${i}`, "2026-10-15");
        await logKey(overdueKey(t.id, "2026-10-15"), "SENT");
      }
      const eleventh = await mkTask(site.id, "Onzième", YESTERDAY);
      const soon = await mkTask(site.id, "Demain", TOMORROW);
      const keys = (await rem.collectTaskReminders(ctx)).map((a) => a.key);
      expect(keys).toEqual([`seo:task_due_soon:${soon.id}:${TOMORROW}`, overdueKey(eleventh.id, YESTERDAY)]);
    });

    it("une clé en statut non SENT est ré-émise", async () => {
      const site = await mkSite("Alpha");
      const failed = await mkTask(site.id, "Échec", YESTERDAY);
      const sent = await mkTask(site.id, "Envoyé", YESTERDAY);
      await logKey(overdueKey(failed.id, YESTERDAY), "FAILED");
      await logKey(overdueKey(sent.id, YESTERDAY), "SENT");
      const keys = (await rem.collectTaskReminders(ctx)).map((a) => a.key);
      expect(keys).toEqual([overdueKey(failed.id, YESTERDAY)]);
    });

    it("le plafond reste de 10 par site après exclusion", async () => {
      const site = await mkSite("Alpha");
      const other = await mkSite("Beta");
      for (let i = 0; i < 5; i++) {
        const t = await mkTask(site.id, `sent${i}`, "2026-10-15");
        await logKey(overdueKey(t.id, "2026-10-15"), "SENT");
      }
      for (let i = 0; i < 20; i++) await mkTask(site.id, `new${i}`, "2026-10-17");
      await mkTask(other.id, "b", YESTERDAY);
      const alerts = await rem.collectTaskReminders(ctx);
      expect(alerts.filter((a) => a.text.includes("(Alpha)"))).toHaveLength(10);
      expect(alerts.filter((a) => a.text.includes("(Beta)"))).toHaveLength(1);
      expect(alerts.every((a) => !a.text.includes("sent"))).toBe(true);
    });
  });

  it("ne rappelle pas un retard de plus de 7 jours", async () => {
    const site = await mkSite("Alpha");
    const old = await mkTask(site.id, "Très en retard", "2026-10-13"); // 8 jours
    const edge = await mkTask(site.id, "Limite", "2026-10-14"); // 7 jours
    const keys = (await rem.collectTaskReminders(ctx)).map((x) => x.key);
    expect(keys).toEqual([`seo:task_overdue:${edge.id}:2026-10-14`]);
    expect(keys.join()).not.toContain(old.id);
  });

  it("avec `since`, ignore les retards dont l'échéance précède le jour de la fenêtre, sans toucher à la veille", async () => {
    const site = await mkSite("Alpha");
    const before = await mkTask(site.id, "Avant la fenêtre", "2026-10-18");
    const onDay = await mkTask(site.id, "Le jour de la fenêtre", "2026-10-19");
    const soon = await mkTask(site.id, "Demain", TOMORROW);
    const since = new Date(2026, 9, 19, 8, 0, 0);
    const keys = (await rem.collectTaskReminders({ ...ctx, since })).map((x) => x.key);
    expect(keys).toEqual([`seo:task_due_soon:${soon.id}:${TOMORROW}`, `seo:task_overdue:${onDay.id}:2026-10-19`]);
    expect(keys.join()).not.toContain(before.id);
    // Un `since` très ancien ne rouvre pas les retards de plus de 7 jours.
    const withOldSince = (await rem.collectTaskReminders({ ...ctx, since: new Date(2026, 0, 1) })).map((x) => x.key);
    expect(withOldSince).toHaveLength(3);
  });

  it("ne renvoie rien sans site ni tâche", async () => {
    expect(await rem.collectTaskReminders(ctx)).toEqual([]);
    await mkSite("Alpha");
    expect(await rem.collectTaskReminders(ctx)).toEqual([]);
  });
});

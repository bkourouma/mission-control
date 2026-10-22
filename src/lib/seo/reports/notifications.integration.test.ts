import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Notifications des rapports contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let n: typeof import("./notifications");

const NOW = new Date(2026, 9, 14, 10, 0, 0);
const APP = "https://mission.exemple.test/";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-repnotif-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  n = await import("./notifications");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoReportRun.deleteMany();
  await db.prisma.seoReport.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.account.deleteMany();
});

async function setup(o: { archived?: boolean; autoSend?: boolean; sender?: boolean; recipients?: string[]; name?: string } = {}) {
  await db.prisma.site.create({ data: { id: "s1", name: "Mon site", domain: "mon-site.com", scopeValue: "mon-site.com", archivedAt: o.archived ? new Date() : null } });
  let senderAccountId: string | null = null;
  if (o.sender) {
    const acc = await db.prisma.account.create({ data: { label: "x", email: "exp@exemple.test", provider: "IMAP", settings: {}, credentialsEnc: "x" } });
    senderAccountId = acc.id;
  }
  await db.prisma.seoReport.create({
    data: { id: "r1", siteId: "s1", name: o.name ?? "Mensuel", autoSend: o.autoSend ?? true, senderAccountId, recipients: JSON.stringify(o.recipients ?? []) },
  });
}

async function run(id: string, status: string, o: { createdAt?: Date; manual?: boolean; error?: string } = {}) {
  await db.prisma.seoReportRun.create({
    data: {
      id,
      reportId: "r1",
      siteId: "s1",
      periodStart: "2026-09-01",
      periodEnd: "2026-09-30",
      status,
      error: o.error ?? null,
      dedupKey: o.manual ? `report:r1:2026-09-01:2026-09-30:manual:${id}` : `report:r1:2026-09-01:2026-09-30:${id}`,
      createdAt: o.createdAt ?? new Date(NOW.getTime() - 3_600_000),
    },
  });
}

const collect = (since?: Date) => n.collectReportNotifications({ now: NOW, appUrl: APP, since });

describe("notifications des rapports", () => {
  it("rapport prêt à relire quand l'envoi automatique est désactivé", async () => {
    await setup({ autoSend: false, sender: true, recipients: ["a@exemple.test"] });
    await run("u1", "READY");
    const out = await collect();
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe("seo:report_ready:u1");
    expect(out[0].kind).toBe("seo");
    expect(out[0].text).toContain("📑 Rapport « Mensuel » prêt à relire — Mon site, du 1 sept. 2026 au 30 sept. 2026");
    expect(out[0].text.split("\n")[1]).toBe("https://mission.exemple.test/seo/s1/rapports/r1");
  });

  it("rapport prêt à relire sans compte expéditeur, ou sans destinataire", async () => {
    await setup({ autoSend: true, sender: false, recipients: ["a@exemple.test"] });
    await run("u1", "READY");
    expect((await collect()).map((a) => a.key)).toEqual(["seo:report_ready:u1"]);
    await db.prisma.seoReport.update({ where: { id: "r1" }, data: { recipients: "[]" } });
    expect((await collect()).map((a) => a.key)).toEqual(["seo:report_ready:u1"]);
  });

  it("aucune notification quand l'envoi automatique va partir", async () => {
    await setup({ autoSend: true, sender: true, recipients: ["a@exemple.test"] });
    await run("u1", "READY");
    await run("u2", "DRAFT");
    expect(await collect()).toEqual([]);
  });

  it("rapport envoyé", async () => {
    await setup({ autoSend: true, sender: true, recipients: ["secret@exemple.test"] });
    await run("u1", "SENT");
    const out = await collect();
    expect(out.map((a) => a.key)).toEqual(["seo:report_sent:u1"]);
    expect(out[0].text).toContain("📨 Rapport « Mensuel » envoyé");
    expect(out[0].text).not.toContain("secret@exemple.test");
  });

  it("échec : texte sans message technique ni adresse", async () => {
    await setup({ autoSend: true, sender: true, recipients: ["secret@exemple.test"] });
    await run("u1", "FAILED", { error: "Échec après 3 essais : SMTP refusé pour secret@exemple.test (C:\\data\\x.pdf)" });
    const out = await collect();
    expect(out.map((a) => a.key)).toEqual(["seo:report_failed:u1"]);
    expect(out[0].text).toContain("Le rapport n'a pas pu être produit ou envoyé.");
    expect(out[0].text).not.toMatch(/SMTP|secret@|C:\\|\.pdf/);
  });

  it("ignore les rapports produits à la demande et les sites archivés", async () => {
    await setup({ autoSend: false });
    await run("m1", "READY", { manual: true });
    expect(await collect()).toEqual([]);
    await db.prisma.seoReportRun.deleteMany();
    await run("u1", "READY");
    await db.prisma.site.update({ where: { id: "s1" }, data: { archivedAt: new Date() } });
    expect(await collect()).toEqual([]);
  });

  it("clés stables d'un appel à l'autre, triées par date de création", async () => {
    await setup({ autoSend: false });
    await run("b", "READY", { createdAt: new Date(NOW.getTime() - 3_600_000) });
    await run("a", "SENT", { createdAt: new Date(NOW.getTime() - 7_200_000) });
    await run("c", "FAILED", { createdAt: new Date(NOW.getTime() - 1_800_000) });
    const first = await collect();
    const second = await collect();
    expect(first.map((a) => a.key)).toEqual(["seo:report_sent:a", "seo:report_ready:b", "seo:report_failed:c"]);
    expect(second).toEqual(first);
    for (const a of first) expect(a.key.split(":")).toHaveLength(3);
  });

  it("respecte `since` et la fenêtre de 48 h par défaut", async () => {
    await setup({ autoSend: false });
    await run("old", "READY", { createdAt: new Date(NOW.getTime() - 49 * 3_600_000) });
    await run("recent", "READY", { createdAt: new Date(NOW.getTime() - 2 * 3_600_000) });
    expect((await collect()).map((a) => a.key)).toEqual(["seo:report_ready:recent"]);
    expect((await collect(new Date(NOW.getTime() - 72 * 3_600_000))).map((a) => a.key)).toEqual(["seo:report_ready:old", "seo:report_ready:recent"]);
    expect(await collect(new Date(NOW.getTime() - 60_000))).toEqual([]);
  });

  it("tronque le nom du rapport à 80 caractères", async () => {
    await setup({ autoSend: false, name: "N".repeat(200) });
    await run("u1", "READY");
    const [a] = await collect();
    expect(a.text).not.toContain("N".repeat(81));
    expect(a.text).toContain("N".repeat(40));
  });
});

describe("hasRecipients", () => {
  it("lit la liste JSON et tolère une valeur illisible", () => {
    expect(n.hasRecipients('["a@b.c"]')).toBe(true);
    expect(n.hasRecipients("[]")).toBe(false);
    expect(n.hasRecipients('[" "]')).toBe(false);
    expect(n.hasRecipients("pas du json")).toBe(false);
    expect(n.hasRecipients('{"a":1}')).toBe(false);
  });
});

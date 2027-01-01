import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "@/lib/alerts/retry";
import { HttpError } from "@/lib/http";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import type { SendFromAccountInput } from "@/lib/email/send";

/** Envoi des alertes SEO par e-mail sur une base SQLite temporaire. Aucun e-mail réel : `send` est toujours simulé. */

const NOW = new Date("2026-12-05T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const APP = "https://mc.exemple.test";

let t: TestDb;
let mail: typeof import("./email");
let siteId: string;
let accountId: string;
let n = 0;

const prisma = () => t.db.prisma;
const okSend = () => vi.fn(async (...args: [SendFromAccountInput]) => (void args,  ({ ok: true as const, simulated: true, savedToSent: false })));

beforeAll(async () => {
  t = await openTestDb("mc-seo-email-");
  mail = await import("./email");
}, 60_000);
afterAll(async () => {
  await t.close();
});

async function seedAccount(): Promise<string> {
  return (await prisma().account.create({ data: { label: "Exp", email: `exp${++n}@exemple.test`, provider: "IMAP", settings: {}, credentialsEnc: "x" } })).id;
}

async function enableEmail(site: string, over: Record<string, unknown> = {}) {
  await prisma().seoSiteAlertSettings.upsert({
    where: { siteId: site },
    create: { siteId: site, emailEnabled: true, emailTo: "dest@exemple.test", ...over },
    update: { emailEnabled: true, emailTo: "dest@exemple.test", ...over },
  });
}

const mkAlert = (over: Record<string, unknown> = {}, site = siteId) =>
  prisma().seoAlert.create({ data: { siteId: site, kind: "position_drop", dedupKey: `seo:email:${++n}`, subject: "s", title: `Alerte ${n}`, firstSeenAt: hoursAgo(1), ...over } });

const mkReport = (site: string, senderAccountId: string | null, createdAt = hoursAgo(100)) =>
  prisma().seoReport.create({ data: { siteId: site, name: "Rapport", senderAccountId, createdAt } });

beforeEach(async () => {
  const p = prisma();
  await p.alertLog.deleteMany();
  await p.seoAlert.deleteMany();
  await p.seoReport.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.alertSettings.deleteMany();
  await p.account.deleteMany();
  await p.site.deleteMany();
  await p.alertSettings.create({ data: { id: "default", quietEnabled: false } });
  siteId = (await seedSite(t)).id;
  accountId = await seedAccount();
  await mkReport(siteId, accountId);
  await enableEmail(siteId);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const run = (send: ReturnType<typeof okSend>, now = NOW) => mail.dispatchSeoAlertEmails({ now, send, appUrl: APP });
const mailLogs = () => prisma().alertLog.findMany({ where: { dedupKey: { startsWith: "seomail:" } }, orderBy: { dedupKey: "asc" } });

describe("dispatchSeoAlertEmails", () => {
  it("alerte ouverte : un envoi simulé, journal SENT, alerte intacte ; deuxième passage : rien", async () => {
    const a = await mkAlert({ severity: "critical", title: "« velo route » perd 8 places" });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const input = send.mock.calls[0]![0];
    expect(input).toMatchObject({ accountId, to: ["dest@exemple.test"], subject: "Alertes SEO — Test (1)" });
    expect(input.text).toContain("« velo route » perd 8 places");
    expect(input.text).toContain(`${APP}/seo/${siteId}/alertes`);

    const logs = await mailLogs();
    expect(logs.filter((l) => l.dedupKey === `seomail:${a.id}`)).toMatchObject([{ status: "SENT", kind: "seo-email", attempts: 1 }]);
    expect(logs.some((l) => l.dedupKey.startsWith(`seomail:batch:${siteId}:`))).toBe(true);
    const after = await prisma().seoAlert.findUniqueOrThrow({ where: { id: a.id } });
    expect(after).toMatchObject({ status: "OPEN", notifiedAt: null, title: a.title });
    expect(await prisma().alertLog.count({ where: { dedupKey: { startsWith: "seo:" } } })).toBe(0);

    expect(await run(send, new Date(NOW.getTime() + 60_000))).toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("une nouvelle alerte plus tard : nouvel e-mail avec elle seule", async () => {
    await mkAlert();
    const send = okSend();
    await run(send);
    const b = await mkAlert({ title: "Nouvelle" });
    await run(send, new Date(NOW.getTime() + 60_000));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].text).toContain("Nouvelle");
    expect(await prisma().alertLog.count({ where: { dedupKey: `seomail:${b.id}` } })).toBe(1);
  });

  it("échec simulé : FAILED journalisé sans secret, alerte intacte ; réessai après 5 minutes", async () => {
    const a = await mkAlert();
    const failing = vi.fn(async () => {
      throw new Error("mot de passe=secret123 refusé");
    });
    expect(await run(failing as never)).toEqual({ sent: 0, failed: 1 });
    const [log] = (await mailLogs()).filter((l) => l.dedupKey === `seomail:${a.id}`);
    expect(log).toMatchObject({ status: "FAILED", attempts: 1, error: mail.SEND_FAILED_MESSAGE });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret123");
    expect(await prisma().seoAlert.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "OPEN", notifiedAt: null });
    expect(await prisma().alertLog.count({ where: { kind: "seo-email-batch" } })).toBe(0);

    // trop tôt : rien
    const send = okSend();
    await run(send, new Date(NOW.getTime() + 60_000));
    expect(send).not.toHaveBeenCalled();
    // après le délai : réessai réussi
    expect(await run(send, new Date(NOW.getTime() + RETRY_DELAY_MS + 1000))).toEqual({ sent: 1, failed: 0 });
    expect(await prisma().alertLog.findUniqueOrThrow({ where: { dedupKey: `seomail:${a.id}` } })).toMatchObject({ status: "SENT", attempts: 2, error: null });
  });

  it("garde le message français d'une HttpError d'envoi", async () => {
    await mkAlert();
    const send = vi.fn(async () => {
      throw new HttpError(502, "Envoi impossible : serveur injoignable.");
    });
    await run(send as never);
    const logs = await mailLogs();
    expect(logs[0]?.error).toBe("Envoi impossible : serveur injoignable.");
  });

  it("abandonne après MAX_ATTEMPTS échecs", async () => {
    const a = await mkAlert();
    const failing = vi.fn(async () => {
      throw new Error("x");
    });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await run(failing as never, new Date(NOW.getTime() + i * (RETRY_DELAY_MS + 1000)));
    expect(failing).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    const send = okSend();
    await run(send, new Date(NOW.getTime() + 10 * (RETRY_DELAY_MS + 1000)));
    expect(send).not.toHaveBeenCalled();
    expect((await prisma().alertLog.findUniqueOrThrow({ where: { dedupKey: `seomail:${a.id}` } })).attempts).toBe(MAX_ATTEMPTS);
  });

  it("emailEnabled faux, emailTo vide, site coupé ou archivé : rien", async () => {
    await mkAlert();
    const send = okSend();
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { emailEnabled: false } });
    await run(send);
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { emailEnabled: true, emailTo: null } });
    await run(send);
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { emailTo: "dest@exemple.test", enabled: false } });
    await run(send);
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { enabled: true } });
    await prisma().site.update({ where: { id: siteId }, data: { archivedAt: NOW } });
    await run(send);
    expect(send).not.toHaveBeenCalled();
    expect(await mailLogs()).toHaveLength(0);
  });

  it("site sans réglages en base : rien (désactivé par défaut)", async () => {
    await prisma().seoSiteAlertSettings.deleteMany();
    await mkAlert();
    const send = okSend();
    await run(send);
    expect(send).not.toHaveBeenCalled();
  });

  it("sans compte expéditeur : rien, message journalisé, aucun compte pris au hasard", async () => {
    await prisma().seoReport.deleteMany();
    await mkReport(siteId, null);
    await seedAccount(); // un autre compte existe : il ne doit pas être choisi
    await mkAlert();
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain(mail.NO_SENDER_MESSAGE);
    expect(await mailLogs()).toHaveLength(0);
  });

  it("compte expéditeur : celui du rapport le plus récent qui en a un", async () => {
    const recent = await seedAccount();
    await mkReport(siteId, recent, hoursAgo(10));
    await mkReport(siteId, null, hoursAgo(1)); // plus récent mais sans compte : ignoré
    await mkAlert();
    const send = okSend();
    await run(send);
    expect(send.mock.calls[0]![0].accountId).toBe(recent);
  });

  it("regroupe : 5 alertes détaillées + « …et N autres », un seul e-mail", async () => {
    for (let i = 0; i < 8; i++) await mkAlert({ title: `Titre ${i}`, firstSeenAt: hoursAgo(8 - i) });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const { subject, text } = send.mock.calls[0]![0];
    expect(subject).toBe("Alertes SEO — Test (8)");
    expect(text).toContain("…et 3 autres alertes.");
    const logs = await mailLogs();
    expect(logs.filter((l) => /^seomail:[a-z0-9]+$/.test(l.dedupKey) && !l.dedupKey.includes(":more:"))).toHaveLength(5);
    expect(logs.filter((l) => l.dedupKey.startsWith("seomail:more:3:"))).toHaveLength(1);
    // Les trois alertes résumées ne repartent pas au passage suivant.
    await run(send, new Date(NOW.getTime() + 60_000));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("types coupés par les interrupteurs du site, alertes anciennes, résolues et vues : ignorés", async () => {
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { leaveTop10: false } });
    await mkAlert({ kind: "leave_top10" });
    await mkAlert({ firstSeenAt: hoursAgo(13) });
    await mkAlert({ status: "RESOLVED" });
    await mkAlert({ status: "SEEN" });
    const send = okSend();
    await run(send);
    expect(send).not.toHaveBeenCalled();
    const ok = await mkAlert({ kind: "traffic_anomaly", title: "Variation inhabituelle" });
    await run(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await prisma().alertLog.count({ where: { dedupKey: `seomail:${ok.id}` } })).toBe(1);
  });

  it("alerte déjà notifiée par WhatsApp (notifiedAt) : part quand même par e-mail, notifiedAt inchangé", async () => {
    const at = hoursAgo(1);
    const a = await mkAlert({ notifiedAt: at });
    const send = okSend();
    await run(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await prisma().seoAlert.findUniqueOrThrow({ where: { id: a.id } })).notifiedAt?.getTime()).toBe(at.getTime());
  });

  it("alertSeo coupé : aucun e-mail", async () => {
    await prisma().alertSettings.update({ where: { id: "default" }, data: { alertSeo: false } });
    await mkAlert();
    const send = okSend();
    await run(send);
    expect(send).not.toHaveBeenCalled();
  });

  it("heures calmes : rien ne part, tout attend, puis part une fois la plage terminée", async () => {
    const pad = (x: number) => String(x).padStart(2, "0");
    const start = `${pad(NOW.getHours())}:00`;
    const end = `${pad((NOW.getHours() + 1) % 24)}:00`;
    await prisma().alertSettings.update({ where: { id: "default" }, data: { quietEnabled: true, quietStart: start, quietEnd: end } });
    await mkAlert();
    const send = okSend();
    await run(send);
    expect(send).not.toHaveBeenCalled();
    expect(await mailLogs()).toHaveLength(0);
    await run(send, new Date(NOW.getTime() + 2 * 3_600_000)); // 2 h plus tard : plage terminée
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("limite de 6 e-mails par heure et par site (un autre site n'est pas touché)", async () => {
    const other = (await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" })).id;
    await mkReport(other, accountId);
    await enableEmail(other);
    const send = okSend();
    for (let i = 0; i < 6; i++) {
      await mkAlert({ title: `Site 1 – ${i}` });
      await run(send, new Date(NOW.getTime() + i * 60_000));
    }
    expect(send).toHaveBeenCalledTimes(6);
    await mkAlert({ title: "Septième" });
    await mkAlert({ title: "Autre site" }, other);
    await run(send, new Date(NOW.getTime() + 7 * 60_000));
    expect(send).toHaveBeenCalledTimes(7); // seul l'autre site est parti
    expect(send.mock.calls[6]![0].subject).toContain("Autre");
    // Une heure plus tard : le septième part.
    await run(send, new Date(NOW.getTime() + 61 * 60_000 + 5 * 60_000));
    expect(send).toHaveBeenCalledTimes(8);
    expect(send.mock.calls[7]![0].text).toContain("Septième");
  });

  it("les journaux « seomail: » n'interfèrent pas avec la collecte WhatsApp", async () => {
    const { collectSeoAlerts } = await import("./collect");
    const { getAlertSettings } = await import("@/lib/alerts/settings");
    const a = await mkAlert({ severity: "critical" });
    await run(okSend());
    const pending = await collectSeoAlerts(await getAlertSettings(), { now: NOW, appUrl: APP });
    expect(pending.map((p) => p.key)).toContain(a.dedupKey);
    expect((await prisma().seoAlert.findUniqueOrThrow({ where: { id: a.id } })).notifiedAt).toBeNull();
  });

  it("plus de 1 000 journaux d'e-mail d'autres sites : une alerte déjà envoyée ne repart pas", async () => {
    const a = await mkAlert();
    // 1 100 journaux récents d'autres alertes, écrits AVANT celui de l'alerte du site (l'ancienne lecture en gardait 1 000).
    const others = Array.from({ length: 1100 }, (_, i) => ({ dedupKey: `seomail:autre${i}`, kind: "seo-email", text: "x", status: "SENT", createdAt: hoursAgo(2), updatedAt: hoursAgo(2) }));
    await prisma().alertLog.createMany({ data: others });
    await prisma().alertLog.create({ data: { dedupKey: `seomail:${a.id}`, kind: "seo-email", text: "x", status: "SENT", createdAt: hoursAgo(0.5), updatedAt: hoursAgo(0.5) } });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("plus de 1 000 journaux d'autres sites : une alerte résumée dans une ligne « …et N autres » ne repart pas", async () => {
    const a = await mkAlert();
    const b = await mkAlert();
    const others = Array.from({ length: 1100 }, (_, i) => ({ dedupKey: `seomail:autre${i}`, kind: "seo-email", text: "x", status: "SENT", createdAt: hoursAgo(2), updatedAt: hoursAgo(2) }));
    await prisma().alertLog.createMany({ data: others });
    await prisma().alertLog.create({ data: { dedupKey: `seomail:more:2:${a.id}.${b.id}`, kind: "seo-email", text: "x", status: "SENT", createdAt: hoursAgo(0.5), updatedAt: hoursAgo(0.5) } });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 0, failed: 0 });
  });

  it("hausse inhabituelle du trafic (information) : jamais envoyée par e-mail", async () => {
    const up = await mkAlert({ kind: "traffic_anomaly", severity: "info", title: "Variation inhabituelle du trafic : 45 % d'impressions en plus" });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(await prisma().alertLog.count({ where: { dedupKey: `seomail:${up.id}` } })).toBe(0);
    expect(await prisma().seoAlert.findUniqueOrThrow({ where: { id: up.id } })).toMatchObject({ status: "OPEN" });
  });

  it("non-régression : tous les autres types et gravités partent par e-mail, la hausse seule est écartée", async () => {
    const sentKinds = [
      { kind: "traffic_anomaly", severity: "warning" },
      { kind: "traffic_anomaly", severity: "critical" },
      { kind: "new_keywords", severity: "info" },
      { kind: "traffic_drop", severity: "warning" },
      { kind: "position_drop", severity: "info" },
      { kind: "page_error", severity: "critical" },
      { kind: "competitor_ahead", severity: "warning" },
      { kind: "digest", severity: "info" },
      { kind: "custom", severity: "info" },
    ];
    for (const over of sentKinds) await mkAlert({ ...over, title: `${over.kind}/${over.severity}` });
    await mkAlert({ kind: "traffic_anomaly", severity: "info", title: "hausse" });
    const send = okSend();
    expect(await run(send)).toEqual({ sent: 1, failed: 0 });
    expect(send.mock.calls[0]![0].subject).toBe(`Alertes SEO — Test (${sentKinds.length})`);
    expect(send.mock.calls[0]![0].text).not.toContain("hausse");
  });
});

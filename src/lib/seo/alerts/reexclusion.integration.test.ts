import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertSettings } from "@/generated/prisma/client";
import type { SendFromAccountInput } from "@/lib/email/send";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "../audit/checks-logic-dbkit";

/**
 * Décision H96 (6 décembre 2026) : une page importante qui sort de l'index, y revient, puis en ressort provoque UN nouveau
 * message par canal (WhatsApp et e-mail) ; une page qui reste exclue n'en provoque aucun. Cycle complet contre une base
 * SQLite temporaire : tick d'indexation, collecte WhatsApp, envoi e-mail (simulé). Aucun message réel.
 */

let t: TestDb;
let tick: typeof import("./indexation-tick");
let collect: typeof import("./collect");
let mail: typeof import("./email");
let siteId: string;

const APP = "https://mc.exemple.test";
const T0 = new Date("2026-12-05T14:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const settings = { alertSeo: true } as AlertSettings;
const prisma = () => t.db.prisma;

const SNAPSHOT = {
  url: "https://exemple.com/",
  version: "GOOGLE_INDEXED_SNAPSHOT",
  verdict: "NEUTRAL",
  coverageState: "Explorée, actuellement non indexée",
  lastCrawlTime: "2026-10-16T10:39:15Z",
};
const EXCLUDED = SNAPSHOT;
const INDEXED = { ...SNAPSHOT, verdict: "PASS", coverageState: "Envoyée et indexée" };
const UNKNOWN = { ...SNAPSHOT, verdict: "VERDICT_UNSPECIFIED", coverageState: null };

beforeAll(async () => {
  t = await openTestDb("mc-reexclusion-");
  tick = await import("./indexation-tick");
  collect = await import("./collect");
  mail = await import("./email");
}, 60_000);
afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  const p = prisma();
  await p.alertLog.deleteMany();
  await p.seoAlert.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoCollectionJob.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.seoReport.deleteMany();
  await p.alertSettings.deleteMany();
  await p.account.deleteMany();
  await resetAuditTables(t);
  await p.alertSettings.create({ data: { id: "default", quietEnabled: false } });
  siteId = (await seedSite(t)).id;
  const account = await p.account.create({ data: { label: "Exp", email: "exp@exemple.test", provider: "IMAP", settings: {}, credentialsEnc: "x" } });
  await p.seoReport.create({ data: { siteId, name: "Rapport", senderAccountId: account.id, createdAt: new Date("2026-11-01T00:00:00Z") } });
  await p.seoSiteAlertSettings.create({ data: { siteId, emailEnabled: true, emailTo: "dest@exemple.test" } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function inspect(data: Record<string, unknown>, minutes: number) {
  await prisma().seoCollectionJob.create({
    data: { siteId, kind: "URL_INSPECTION", status: "DONE", stage: "MEASURED", payload: JSON.stringify({ url: data.url }), result: JSON.stringify(data), finishedAt: at(minutes - 5) },
  });
}

/** Un tour du moteur WhatsApp : collecte, retrait de ce qui est déjà journalisé SENT (comme `dropAlreadyHandled`), journal SENT. */
async function whatsappRound(now: Date): Promise<string[]> {
  const pending = await collect.collectSeoAlerts(settings, { now, appUrl: APP });
  const sent: string[] = [];
  for (const a of pending) {
    const log = await prisma().alertLog.findUnique({ where: { dedupKey: a.key } });
    if (log?.status === "SENT") continue;
    await prisma().alertLog.upsert({ where: { dedupKey: a.key }, create: { dedupKey: a.key, kind: a.kind, text: a.text, status: "SENT" }, update: { status: "SENT" } });
    sent.push(a.text);
  }
  return sent;
}

/** Un tour de l'envoi e-mail ; renvoie les textes des messages partis. */
async function emailRound(now: Date): Promise<string[]> {
  const out: string[] = [];
  const send = vi.fn(async (input: SendFromAccountInput) => (out.push(input.text), { ok: true as const, simulated: true, savedToSent: false }));
  await mail.dispatchSeoAlertEmails({ now, send, appUrl: APP });
  return out;
}

/** Les deux canaux au même instant. */
async function round(now: Date) {
  return { whatsapp: await whatsappRound(now), email: await emailRound(now) };
}
const only = () => prisma().seoAlert.findFirstOrThrow({ where: { siteId } });

describe("réexclusion d'une page importante (décision H96)", () => {
  it("exclue, envoyée, vue indexée, de nouveau exclue : un nouveau message par canal, une seule fois", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    const first = await round(T0);
    expect(first.whatsapp).toHaveLength(1);
    expect(first.email).toHaveLength(1);
    expect(first.whatsapp[0]).toContain("Page d'accueil exclue de l'index Google");
    await prisma().seoAlert.update({ where: { id: (await only()).id }, data: { notifiedAt: at(1) } }); // ce que fait syncNotified
    expect(await round(at(2))).toEqual({ whatsapp: [], email: [] });

    // Vue indexée : alerte résolue, rien ne part, retour noté.
    await inspect(INDEXED, 60);
    expect(await tick.seoIndexationAlertsTick({ now: at(60) })).toBe(1);
    const resolved = await only();
    expect(resolved).toMatchObject({ status: "RESOLVED", autoResolved: true });
    expect(JSON.parse(resolved.detail).returnedToIndex).toBe(true);
    expect(await round(at(61))).toEqual({ whatsapp: [], email: [] });

    // De nouveau exclue : rouverte, un message par canal.
    await inspect(EXCLUDED, 120);
    expect(await tick.seoIndexationAlertsTick({ now: at(120) })).toBe(1);
    const reopened = await only();
    expect(reopened).toMatchObject({ status: "OPEN", autoResolved: false, resolvedAt: null, notifiedAt: null });
    expect(reopened.firstSeenAt).toEqual(at(120));
    expect(reopened.title).toBe("Page d'accueil de nouveau exclue de l'index Google : Explorée, actuellement non indexée");
    expect(JSON.parse(reopened.detail)).toMatchObject({ reentry: true, note: expect.stringContaining("Cette page était revenue dans l’index de Google ; elle en est de nouveau exclue.") });
    expect(JSON.parse(reopened.detail).returnedToIndex).toBeUndefined();

    const second = await round(at(121));
    expect(second.whatsapp).toHaveLength(1);
    expect(second.whatsapp[0]).toContain("de nouveau exclue de l'index Google");
    expect(second.whatsapp[0]).toContain("dans l'index → exclue");
    expect(second.email).toHaveLength(1);
    expect(second.email[0]).toContain("de nouveau exclue de l'index Google");

    // Pas de rappel ensuite, même après d'autres passages, y compris avec une inspection rafraîchie.
    await prisma().seoAlert.update({ where: { id: reopened.id }, data: { notifiedAt: at(122) } });
    await inspect(EXCLUDED, 180);
    expect(await tick.seoIndexationAlertsTick({ now: at(180) })).toBe(0);
    expect(await tick.seoIndexationAlertsTick({ now: at(181) })).toBe(0);
    expect(await round(at(182))).toEqual({ whatsapp: [], email: [] });
    expect((await only()).title).toContain("de nouveau exclue");
    // L'historique du premier envoi est gardé.
    const logs = await prisma().alertLog.findMany({ where: { dedupKey: { contains: "#" } } });
    expect(logs).toHaveLength(2);
    expect(logs.some((l) => l.dedupKey.startsWith("seo:page_not_indexed:"))).toBe(true);
    expect(logs.some((l) => l.dedupKey.startsWith("seomail:"))).toBe(true);
  });

  it("deux passages de réconciliation avec les mêmes entrées ne réarment ni ne rouvrent deux fois", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await round(T0);
    await inspect(INDEXED, 60);
    await tick.seoIndexationAlertsTick({ now: at(60) });
    expect(await tick.seoIndexationAlertsTick({ now: at(60) })).toBe(0); // second passage « indexée » : rien
    await inspect(EXCLUDED, 120);
    expect(await tick.seoIndexationAlertsTick({ now: at(120) })).toBe(1);
    const afterFirst = await only();
    expect(await tick.seoIndexationAlertsTick({ now: at(120) })).toBe(0);
    const afterSecond = await only();
    expect(afterSecond.firstSeenAt).toEqual(afterFirst.firstSeenAt);
    expect(afterSecond.notifiedAt).toBeNull();
    expect((await round(at(121))).whatsapp).toHaveLength(1);
    expect((await round(at(121))).whatsapp).toHaveLength(0);
  });

  it("exclue en continu (y compris inspection périmée puis rafraîchie) : aucun message de plus", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    expect(await round(T0)).toMatchObject({ whatsapp: [expect.any(String)], email: [expect.any(String)] });
    // Inspection périmée (plus de 14 jours) : l'alerte est gardée telle quelle.
    const later = new Date(T0.getTime() + 20 * 86_400_000);
    await tick.seoIndexationAlertsTick({ now: later });
    expect((await only()).status).toBe("OPEN");
    // Inspection rafraîchie, toujours exclue.
    await prisma().seoCollectionJob.create({
      data: { siteId, kind: "URL_INSPECTION", status: "DONE", stage: "MEASURED", payload: "{}", result: JSON.stringify(EXCLUDED), finishedAt: new Date(later.getTime() - 60_000) },
    });
    await tick.seoIndexationAlertsTick({ now: later });
    expect((await only()).title).toBe("Page d'accueil exclue de l'index Google : Explorée, actuellement non indexée");
    expect(await round(later)).toEqual({ whatsapp: [], email: [] });
  });

  it("résolue pour un verdict inconnu, puis de nouveau exclue : rouverte sans nouveau message", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await round(T0);
    await prisma().seoAlert.update({ where: { id: (await only()).id }, data: { notifiedAt: at(1) } });
    await inspect(UNKNOWN, 60);
    await tick.seoIndexationAlertsTick({ now: at(60) });
    expect(await only()).toMatchObject({ status: "RESOLVED", autoResolved: true });
    expect(JSON.parse((await only()).detail).returnedToIndex).toBeUndefined();
    await inspect(EXCLUDED, 120);
    await tick.seoIndexationAlertsTick({ now: at(120) });
    expect(await only()).toMatchObject({ status: "OPEN", notifiedAt: at(1) });
    expect((await only()).title).toBe("Page d'accueil exclue de l'index Google : Explorée, actuellement non indexée");
    expect(await round(at(121))).toEqual({ whatsapp: [], email: [] });
  });

  it("interrupteur du site coupé puis remis : aucun nouveau message", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await round(T0);
    await prisma().seoAlert.update({ where: { id: (await only()).id }, data: { notifiedAt: at(1) } });
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { pageError: false } });
    await tick.seoIndexationAlertsTick({ now: at(30) });
    expect((await only()).status).toBe("RESOLVED");
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { pageError: true } });
    await tick.seoIndexationAlertsTick({ now: at(60) });
    expect((await only()).status).toBe("OPEN");
    expect(await round(at(61))).toEqual({ whatsapp: [], email: [] });
  });

  it("interrupteur coupé pendant que la page est indexée : ce n'est pas un retour constaté", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await round(T0);
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { enabled: false } });
    await tick.seoIndexationAlertsTick({ now: at(30) });
    await inspect(INDEXED, 60);
    await tick.seoIndexationAlertsTick({ now: at(60) }); // coupé : la règle n'est pas évaluée, rien n'est noté
    expect(JSON.parse((await only()).detail).returnedToIndex).toBeUndefined();
    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { enabled: true } });
    await inspect(EXCLUDED, 120);
    await tick.seoIndexationAlertsTick({ now: at(120) });
    expect(await round(at(121))).toEqual({ whatsapp: [], email: [] });
  });

  it("résolue à la main : reste résolue, même après un retour dans l'index et une nouvelle exclusion", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await round(T0);
    await prisma().seoAlert.update({ where: { id: (await only()).id }, data: { status: "RESOLVED", resolvedAt: at(10), autoResolved: false } });
    await inspect(INDEXED, 60);
    await tick.seoIndexationAlertsTick({ now: at(60) });
    expect(JSON.parse((await only()).detail).returnedToIndex).toBeUndefined();
    await inspect(EXCLUDED, 120);
    await tick.seoIndexationAlertsTick({ now: at(120) });
    expect(await only()).toMatchObject({ status: "RESOLVED", autoResolved: false });
    expect(await round(at(121))).toEqual({ whatsapp: [], email: [] });
  });

  it("une alerte résolue n'est jamais envoyée, même avec notifiedAt vide et sans journal", async () => {
    await inspect(EXCLUDED, 0);
    await tick.seoIndexationAlertsTick({ now: T0 });
    await inspect(INDEXED, 30);
    await tick.seoIndexationAlertsTick({ now: at(30) });
    expect((await only()).notifiedAt).toBeNull();
    expect(await round(at(31))).toEqual({ whatsapp: [], email: [] });
  });
});

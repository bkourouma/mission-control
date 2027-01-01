import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ymd } from "@/lib/kanban";
import type { AlertSettings } from "@/generated/prisma/client";
import { composeDigest } from "@/lib/alerts/rules";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { overflowIds, overflowKey } from "@/lib/seo/alerts/overflow-key";

const APP = "http://app.local/";
const NOW = new Date("2026-10-22T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const settings = { alertSeo: true } as AlertSettings;

let t: TestDb;
let collect: typeof import("@/lib/seo/alerts/collect").collectSeoAlerts;

beforeAll(async () => {
  t = await openTestDb("mc-seo-collect-");
  ({ collectSeoAlerts: collect } = await import("@/lib/seo/alerts/collect"));
}, 60_000);
afterAll(async () => {
  await t.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  const { prisma } = t.db;
  await prisma.seoAlert.deleteMany();
  await prisma.seoAlertRule.deleteMany();
  await prisma.seoSiteAlertSettings.deleteMany();
  await prisma.alertLog.deleteMany();
  await prisma.site.deleteMany();
});

let seq = 0;
/** Type par défaut : une alerte qui part tout de suite. Les alertes de position, qui savent attendre, ont leurs propres tests plus bas. */
async function alert(siteId: string, over: Record<string, unknown> = {}) {
  seq += 1;
  return t.db.prisma.seoAlert.create({
    data: {
      siteId,
      kind: "traffic_drop",
      dedupKey: `seo:${over.kind ?? "traffic_drop"}:${siteId}:k${seq}:desktop:2026-10-19`,
      subject: `mot ${seq}`,
      title: `Le mot ${seq} perd des places`,
      detail: JSON.stringify({ before: 4, after: 12, unit: "place" }),
      severity: "warning",
      firstSeenAt: hoursAgo(1),
      ...over,
    },
  });
}
const run = (over: { since?: Date } = {}) => collect(settings, { now: NOW, appUrl: APP, ...over });
const log = (dedupKey: string, status: "SENT" | "FAILED", over: { attempts?: number; updatedAt?: Date } = {}) =>
  t.db.prisma.alertLog.create({ data: { dedupKey, kind: "seo", text: "x", status, attempts: over.attempts ?? 1, updatedAt: over.updatedAt ?? hoursAgo(1) } });

describe("collectSeoAlerts", () => {
  it("ne renvoie rien quand il n'y a rien à notifier", async () => {
    expect(await run()).toEqual([]);
  });

  it("renvoie l'alerte ouverte avec le nom du site, le détail et le lien", async () => {
    const site = await seedSite(t, { name: "Mon Site" });
    const a = await alert(site.id);
    const out = await run();
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe(a.dedupKey);
    expect(out[0].kind).toBe("seo");
    const lines = out[0].text.split("\n");
    expect(lines[0]).toBe(`🟠 Mon Site — ${a.title}`);
    expect(lines[1]).toBe("4 → 12 place");
    expect(lines[2]).toBe(`http://app.local/seo/${site.id}/alertes`);
  });

  it("ignore les alertes résolues, vues, déjà notifiées ou plus anciennes que since", async () => {
    const site = await seedSite(t);
    await alert(site.id, { status: "RESOLVED" });
    await alert(site.id, { status: "SEEN" });
    await alert(site.id, { notifiedAt: hoursAgo(0.5) });
    await alert(site.id, { firstSeenAt: hoursAgo(30) });
    const bonne = await alert(site.id);
    expect((await run()).map((p) => p.key)).toEqual([bonne.dedupKey]);
    expect(await run({ since: hoursAgo(0.2) })).toEqual([]);
  });

  it("ignore un site archivé et les interrupteurs éteints", async () => {
    const archive = await seedSite(t, { name: "Archivé", archivedAt: hoursAgo(5) });
    const coupe = await seedSite(t, { name: "Coupé", domain: "coupe.com", scopeValue: "coupe.com" });
    const partiel = await seedSite(t, { name: "Partiel", domain: "partiel.com", scopeValue: "partiel.com" });
    await alert(archive.id);
    await alert(coupe.id);
    await alert(partiel.id, { kind: "position_drop" });
    const garde = await alert(partiel.id, { kind: "traffic_drop" });
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: coupe.id, enabled: false } });
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: partiel.id, positionDrop: false } });
    expect((await run()).map((p) => p.key)).toEqual([garde.dedupKey]);
  });

  it("une alerte personnalisée dépend de sa règle", async () => {
    const site = await seedSite(t);
    const base = { siteId: site.id, name: "r", target: "tag", tag: "x", condition: "drop", threshold: 3 };
    const off = await t.db.prisma.seoAlertRule.create({ data: { ...base, enabled: false } });
    const on = await t.db.prisma.seoAlertRule.create({ data: { ...base, enabled: true } });
    await alert(site.id, { kind: "custom", ruleId: off.id });
    const ok = await alert(site.id, { kind: "custom", ruleId: on.id });
    expect((await run()).map((p) => p.key)).toEqual([ok.dedupKey]);
  });

  it("synchronisation : un envoi réussi pose notifiedAt et l'alerte n'est plus collectée", async () => {
    const site = await seedSite(t);
    const a = await alert(site.id);
    await log(a.dedupKey, "SENT");
    expect(await run()).toEqual([]);
    const row = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.notifiedAt).not.toBeNull();
  });

  it("un envoi échoué ne marque rien : l'alerte reste collectée pour le moteur", async () => {
    const site = await seedSite(t);
    const a = await alert(site.id);
    await log(a.dedupKey, "FAILED", { updatedAt: hoursAgo(1) }); // plus de 5 minutes : le moteur réessaie
    expect((await run()).map((p) => p.key)).toEqual([a.dedupKey]);
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: a.id } })).notifiedAt).toBeNull();
  });

  it("8 alertes : 5 individuelles puis un débordement ; l'envoi du débordement marque tout", async () => {
    const site = await seedSite(t);
    const all = [];
    for (let i = 0; i < 8; i++) all.push(await alert(site.id, { firstSeenAt: hoursAgo(8 - i) }));
    const out = await run();
    expect(out).toHaveLength(6);
    expect(out.slice(0, 5).map((p) => p.key)).toEqual(all.slice(0, 5).map((a) => a.dedupKey));
    const more = out[5];
    expect(more.key).toBe(overflowKey(all.slice(5).map((a) => a.id)));
    expect(more.text).toBe(`…et 3 autres alertes SEO : http://app.local/seo/${site.id}/alertes`);

    for (const p of out) await log(p.key, "SENT");
    expect(await run()).toEqual([]);
    const restantes = await t.db.prisma.seoAlert.count({ where: { notifiedAt: null } });
    expect(restantes).toBe(0);
  });

  it("cannibalisations d'un site : un seul message, marqué envoyé d'un bloc ; une seule part comme les autres alertes de son site", async () => {
    const site = await seedSite(t, { name: "Mon Site" });
    const seule = await seedSite(t, { name: "Autre Site" });
    for (let i = 0; i < 6; i++) await alert(site.id, { kind: "cannibalisation", subject: `mot ${i}`, dedupKey: `seo:cannibalisation:${site.id}:c${i}:tous:2026-10-12`, firstSeenAt: hoursAgo(2) });
    await alert(site.id, { severity: "critical" });
    await alert(seule.id);
    const une = await alert(seule.id, { kind: "cannibalisation", dedupKey: `seo:cannibalisation:${seule.id}:c:tous:2026-10-12` });
    const out = await run();
    expect(out).toHaveLength(4);
    const groupe = out.find((m) => m.key.startsWith("seo:more:"))!;
    expect(groupe.text).toContain("Mon Site — Cannibalisation possible sur 6 mots-clés");
    expect(groupe.text).toContain("« mot 0 », « mot 1 », « mot 2 » et 3 autres");
    expect(out.map((m) => m.key)).toContain(une.dedupKey);
    await log(groupe.key, "SENT");
    expect(await run()).toHaveLength(3);
    expect(await t.db.prisma.seoAlert.count({ where: { siteId: site.id, notifiedAt: { not: null } } })).toBe(6);
  });

  it("position absente : « 4 → hors du top 100 », jamais « — place »", async () => {
    const site = await seedSite(t);
    await alert(site.id, { kind: "position_drop", severity: "critical", detail: JSON.stringify({ before: 4, after: null, unit: "place" }) });
    expect((await run())[0].text).toContain("4 → hors du top 100\n");
  });

  it("clé de débordement : liste exacte des identifiants (100 au plus), relue sans perte", () => {
    const ids = Array.from({ length: 130 }, (_, i) => `cm${String(i).padStart(4, "0")}abc`);
    const key = overflowKey(ids);
    expect(key.startsWith("seo:more:100:")).toBe(true);
    expect(overflowIds(key)).toEqual(ids.slice(0, 100));
    expect(overflowIds("seo:more:3:a.b")).toEqual([]); // nombre incohérent
    expect(overflowIds("seo:more:1700000000000:3")).toEqual([]); // ancien format
    expect(overflowIds("seo:position_drop:s:k:mobile:2026-10-19")).toEqual([]);
  });

  it("échec d'envoi, nouvelle alerte, puis envoi du débordement seul : les alertes individuelles ne sont PAS marquées", async () => {
    const site = await seedSite(t);
    const all = [];
    for (let i = 0; i < 8; i++) all.push(await alert(site.id, { firstSeenAt: hoursAgo(8 - i) }));
    const first = await run();
    expect(first).toHaveLength(6);
    // Le message groupé échoue : le moteur journalise FAILED pour chaque clé (il y a plus de 5 minutes), rien n'est marqué.
    const old = new Date(NOW.getTime() - 10 * 60_000);
    for (const p of first) await log(p.key, "FAILED", { updatedAt: old });
    // Une nouvelle alerte arrive entre deux cycles : la clé de débordement change (la nouvelle trie après les autres).
    const fresh = await alert(site.id, { firstSeenAt: hoursAgo(0.5) });
    const second = await run();
    expect(second.slice(0, 5).map((p) => p.key)).toEqual(all.slice(0, 5).map((a) => a.dedupKey));
    const more = second[5];
    expect(more.key).not.toBe(first[5].key);
    expect(overflowIds(more.key)).toEqual([...all.slice(5), fresh].map((a) => a.id));
    // Seul le débordement part (les clés individuelles sont suppressées par le moteur, ex. échecs récents) : il est journalisé SENT.
    await log(more.key, "SENT");
    await run();
    const notified = await t.db.prisma.seoAlert.findMany({ where: { notifiedAt: { not: null } }, select: { id: true } });
    expect(notified.map((n) => n.id).sort()).toEqual([...all.slice(5), fresh].map((a) => a.id).sort());
    const individuals = await t.db.prisma.seoAlert.findMany({ where: { id: { in: all.slice(0, 5).map((a) => a.id) } } });
    expect(individuals.every((a) => a.notifiedAt === null)).toBe(true);
  });

  it("des alertes qui partagent le même firstSeenAt ne sont jamais marquées par erreur", async () => {
    const site = await seedSite(t);
    const same = hoursAgo(2);
    const all = [];
    for (let i = 0; i < 8; i++) all.push(await alert(site.id, { firstSeenAt: same }));
    const out = await run();
    await log(out[5].key, "SENT");
    await run();
    const notified = await t.db.prisma.seoAlert.findMany({ where: { notifiedAt: { not: null } }, select: { id: true } });
    expect(notified).toHaveLength(3);
  });

  it("écarte, avant le découpage, ce que le moteur supprimera : FAILED récent ou après 3 essais", async () => {
    const site = await seedSite(t);
    const recent = await alert(site.id, { firstSeenAt: hoursAgo(9) });
    const exhausted = await alert(site.id, { firstSeenAt: hoursAgo(8) });
    const retryable = await alert(site.id, { firstSeenAt: hoursAgo(7) });
    const fresh: typeof recent[] = [];
    for (let i = 0; i < 5; i++) fresh.push(await alert(site.id, { firstSeenAt: hoursAgo(6 - i) }));
    await log(recent.dedupKey, "FAILED", { updatedAt: new Date(NOW.getTime() - 2 * 60_000) });
    await log(exhausted.dedupKey, "FAILED", { attempts: 3, updatedAt: hoursAgo(3) });
    await log(retryable.dedupKey, "FAILED", { attempts: 1, updatedAt: new Date(NOW.getTime() - 6 * 60_000) });
    const out = await run();
    // retryable + 4 premières « fresh » en individuelles, la dernière « fresh » dans le débordement ; les deux supprimées sont absentes.
    expect(out.slice(0, 5).map((p) => p.key)).toEqual([retryable, ...fresh.slice(0, 4)].map((a) => a.dedupKey));
    expect(overflowIds(out[5].key)).toEqual([fresh[4].id]);
    expect(out.map((p) => p.key)).not.toContain(recent.dedupKey);
    expect(out.map((p) => p.key)).not.toContain(exhausted.dedupKey);
  });

  it("le débordement de plusieurs sites pointe vers la liste générale", async () => {
    const a = await seedSite(t, { name: "A" });
    const b = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    for (let i = 0; i < 5; i++) await alert(a.id, { firstSeenAt: hoursAgo(10 - i) });
    await alert(a.id, { firstSeenAt: hoursAgo(2) });
    await alert(b.id, { firstSeenAt: hoursAgo(1) });
    const out = await run();
    expect(out[5].text).toBe("…et 2 autres alertes SEO : http://app.local/seo");
  });

  it("débordement au-delà de 100 : le texte compte les alertes que la clé liste (100), pas tout le reste", async () => {
    const site = await seedSite(t);
    await t.db.prisma.seoAlert.createMany({
      data: Array.from({ length: 5 + 120 }, (_, i) => ({
        siteId: site.id,
        kind: "traffic_drop",
        dedupKey: `seo:traffic_drop:${site.id}:bulk${i}:desktop:2026-10-19`,
        subject: `mot ${i}`,
        title: `Alerte ${i}`,
        detail: "{}",
        severity: "warning",
        firstSeenAt: new Date(hoursAgo(10).getTime() + i * 1000),
      })),
    });
    const out = await run();
    const more = out[5];
    expect(more.text).toContain("…et 100 autres alertes SEO");
    expect(overflowIds(more.key)).toHaveLength(100);
  });

  it("trie par gravité puis par ancienneté", async () => {
    const site = await seedSite(t);
    const info = await alert(site.id, { severity: "info", firstSeenAt: hoursAgo(5) });
    const warn = await alert(site.id, { severity: "warning", firstSeenAt: hoursAgo(4) });
    const critNew = await alert(site.id, { severity: "critical", firstSeenAt: hoursAgo(2) });
    const critOld = await alert(site.id, { severity: "critical", firstSeenAt: hoursAgo(3) });
    const out = await run();
    expect(out.map((p) => p.key)).toEqual([critOld, critNew, warn, info].map((a) => a.dedupKey));
    expect(out[0].text.startsWith("🔴")).toBe(true);
    expect(out[3].text.startsWith("ℹ️")).toBe(true);
  });

  it("tronque le titre et n'expose aucun secret", async () => {
    const site = await seedSite(t, { name: "Site" });
    await alert(site.id, { title: "x".repeat(300), detail: "pas du json" });
    const [p] = await run();
    const lines = p.text.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0].length).toBeLessThanOrEqual("🟠 Site — ".length + 140);
    expect(lines[0].endsWith("…")).toBe(true);
    expect(p.text).not.toMatch(/\?|token|key=|secret|password/i);
  });

  it("est idempotente : deux collectes d'affilée donnent les mêmes clés", async () => {
    const site = await seedSite(t);
    for (let i = 0; i < 7; i++) await alert(site.id, { firstSeenAt: hoursAgo(9 - i) });
    const a = await run();
    const b = await run();
    expect(b.map((p) => p.key)).toEqual(a.map((p) => p.key));
    expect(b.map((p) => p.text)).toEqual(a.map((p) => p.text));
  });

  it("ne fait rien quand l'interrupteur général des alertes SEO est éteint", async () => {
    const site = await seedSite(t);
    await alert(site.id);
    expect(await collect({ alertSeo: false } as AlertSettings, { now: NOW, appUrl: APP })).toEqual([]);
  });

  it("formate proprement en WhatsApp synthétique une alerte position_drop_batch et respecte positionDrop=false", async () => {
    const site = await seedSite(t, { name: "Immotopia" });
    const batch = await alert(site.id, {
      kind: "position_drop_batch",
      dedupKey: `seo:position_drop_batch:${site.id}:mobile:2026-10-19`,
      subject: "5 mots-clés (mobile)",
      title: "Chute groupée de 5 mots-clés sur mobile (semaine du 2026-10-19)",
      severity: "warning",
      detail: JSON.stringify({
        device: "mobile",
        weekStart: "2026-10-19",
        unit: "place",
        items: [
          { label: "logiciel immobilier", keywordId: "k1", query: "logiciel immobilier", before: 3, after: null },
          { label: "gestion locative", keywordId: "k2", query: "gestion locative", before: 5, after: 74 },
          { label: "logiciel syndic", keywordId: "k3", query: "logiciel syndic", before: 4, after: null },
          { label: "crm immobilier", keywordId: "k4", query: "crm immobilier", before: 6, after: null },
          { label: "gestion immobiliere", keywordId: "k5", query: "gestion immobiliere", before: 2, after: 80 },
        ],
        note: "Chute groupée de 5 mots-clés sur le même relevé — anomalie probable de collecte, d'indexation ou de pénalité globale.",
      }),
    });

    const out = await run();
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe(batch.dedupKey);
    const lines = out[0].text.split("\n");
    expect(lines[0]).toBe("🟠 Immotopia — Chute groupée de 5 mots-clés sur mobile (semaine du 2026-10-19)");
    expect(lines[1]).toBe("logiciel immobilier (3 → hors top 100), gestion locative (5 → 74), logiciel syndic (4 → hors top 100) +2 autres");
    expect(lines[2]).toContain("Chute groupée de 5 mots-clés sur le même relevé");
    expect(lines[3]).toBe(`http://app.local/seo/${site.id}/alertes`);

    // Interrupteur positionDrop coupé : l'alerte groupée n'est pas envoyée.
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: site.id, positionDrop: false } });
    expect(await run()).toEqual([]);
  });

  it("les alertes sortent dans la section SEO du message groupé", async () => {
    const site = await seedSite(t, { name: "Mon Site" });
    await alert(site.id);
    await alert(site.id);
    const seo = await run();
    const message = composeDigest([...seo, { key: "vps", kind: "vps-offline", text: "VPS hors ligne" }], "http://app.local");
    expect(message).toContain("🔎 SEO");
    expect(message).toContain("• 🟠 Mon Site — Le mot");
    expect(message.indexOf("🚨 Urgent")).toBeLessThan(message.indexOf("🔎 SEO"));
  });
});

describe("collectSeoAlerts : hausses du trafic jamais envoyées, rien d'autre ne change", () => {
  const kinds = [
    ["page_error", "critical"],
    ["position_drop", "critical"],
    ["position_drop_batch", "warning"],
    ["leave_top10", "critical"],
    ["new_keywords", "info"],
    ["traffic_drop", "warning"],
    ["traffic_drop", "critical"],
    ["new_blocking_issue", "critical"],
    ["competitor_ahead", "warning"],
    ["traffic_anomaly", "warning"],
    ["traffic_anomaly", "critical"],
    ["custom", "info"],
    ["digest", "info"],
  ] as const;

  it("hausse inhabituelle du trafic (information) : jamais collectée, reste ouverte et visible", async () => {
    const site = await seedSite(t);
    const up = await alert(site.id, { kind: "traffic_anomaly", severity: "info", dedupKey: `seo:traffic_anomaly:${site.id}:2026-10-20:clicks` });
    expect(await run()).toEqual([]);
    expect(await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: up.id } })).toMatchObject({ status: "OPEN", notifiedAt: null });
  });

  it.each(kinds)("non-régression : %s (%s) part toujours par WhatsApp", async (kind, severity) => {
    const site = await seedSite(t);
    const a = await alert(site.id, { kind, severity });
    expect((await run()).map((p) => p.key)).toEqual([a.dedupKey]);
  });

  it("la hausse ne prend pas de place : 5 autres alertes partent seules, sans ligne de débordement", async () => {
    const site = await seedSite(t);
    await alert(site.id, { kind: "traffic_anomaly", severity: "info", firstSeenAt: hoursAgo(5) });
    const others = [];
    for (let i = 0; i < 5; i++) others.push(await alert(site.id, { firstSeenAt: hoursAgo(4 - i * 0.5) }));
    const out = await run();
    expect(out.map((p) => p.key)).toEqual(others.map((o) => o.dedupKey));
  });
});

describe("collectSeoAlerts : alertes de position « à surveiller »", () => {
  const PLUS_TARD = new Date("2026-10-26T00:20:00Z");
  const drop = (siteId: string, over: Record<string, unknown> = {}) => alert(siteId, { kind: "position_drop", ...over });
  const at = (now: Date) => collect(settings, { now, appUrl: APP });
  const digest = (siteId: string, now: Date, title = "Récapitulatif de la semaine du 26 octobre 2026 : 3 mots-clés dans le top 10, 1 gain, 0 perte") =>
    alert(siteId, { kind: "digest", dedupKey: `seo:digest:${siteId}:2026-10-26`, severity: "info", title, detail: "{}", firstSeenAt: now });

  it("seule : elle attend, puis part avec le récapitulatif du lundi, même plus de 12 h après", async () => {
    const site = await seedSite(t);
    const a = await drop(site.id);
    expect(await run()).toEqual([]);
    await digest(site.id, PLUS_TARD);
    expect((await at(PLUS_TARD)).map((p) => p.key)).toEqual([a.dedupKey, `seo:digest:${site.id}:2026-10-26`]);
  });

  it("elle part aussi avec toute autre alerte de son site, mais pas avec celle d'un autre site", async () => {
    const site = await seedSite(t, { name: "A" });
    const autre = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    const a = await drop(site.id);
    const b = await alert(autre.id);
    expect((await run()).map((p) => p.key)).toEqual([b.dedupKey]);
    const urgent = await alert(site.id, { severity: "critical" });
    expect((await run()).map((p) => p.key)).toEqual([urgent.dedupKey, a.dedupKey, b.dedupKey]);
  });

  it("sans récapitulatif (interrupteur coupé), elle part tout de suite ; sinon au plus tard au bout de 7 jours", async () => {
    const site = await seedSite(t);
    const a = await drop(site.id);
    expect(await at(new Date(a.firstSeenAt.getTime() + 6.9 * 86_400_000))).toEqual([]);
    expect((await at(new Date(a.firstSeenAt.getTime() + 7.1 * 86_400_000))).map((p) => p.key)).toEqual([a.dedupKey]);
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: site.id, weeklyDigest: false } });
    expect((await run()).map((p) => p.key)).toEqual([a.dedupKey]);
  });

  it("critique : elle part tout de suite, même pour aggraver une alerte déjà annoncée", async () => {
    const site = await seedSite(t, { name: "Mon Site" });
    const a = await drop(site.id, { severity: "critical", subject: "syndic", title: "« syndic » perd 26 places sur mobile", detail: JSON.stringify({ before: 4, after: 30, unit: "place", device: "mobile", announcedAt: "2026-10-19T08:00:00.000Z" }) });
    const out = await run();
    expect(out.map((p) => p.key)).toEqual([a.dedupKey]);
    // Le message dit que la baisse s'aggrave, sans répéter l'annonce.
    expect(out[0].text).toBe(`🔴 Mon Site — La baisse de « syndic » s'aggrave et devient critique : mobile 4 → 30\nhttp://app.local/seo/${site.id}/alertes`);
  });

  it("critique jamais annoncée : le message d'annonce habituel", async () => {
    const site = await seedSite(t);
    const a = await drop(site.id, { severity: "critical" });
    const [p] = await run();
    expect(p.text).toContain(a.title);
    expect(p.text).not.toContain("s'aggrave");
  });

  it("chute groupée aggravée : le nombre de mots-clés, pas la liste déjà envoyée", async () => {
    const site = await seedSite(t);
    const items = ["a", "b", "c"].map((q) => ({ label: q, query: q, before: 3, after: null }));
    await alert(site.id, { kind: "position_drop_batch", severity: "critical", detail: JSON.stringify({ device: "mobile", items, announcedAt: "2026-10-19T08:00:00.000Z" }) });
    const [p] = await run();
    expect(p.text).toContain("La chute groupée de 3 mots-clés sur mobile s'aggrave et devient critique");
    expect(p.text).not.toContain("a (3");
  });

  it("revenue près de son niveau avant l'envoi : rien à annoncer ; elle reste ouverte à l'écran", async () => {
    const site = await seedSite(t);
    const a = await drop(site.id, { detail: JSON.stringify({ before: 4, after: 12, current: 5, unit: "place" }) });
    await digest(site.id, PLUS_TARD);
    expect((await at(PLUS_TARD)).map((p) => p.key)).toEqual([`seo:digest:${site.id}:2026-10-26`]);
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("OPEN");
  });

  it("jamais envoyée : elle part même des semaines après, critique et chute groupée comprises, mais jamais si elle date d'avant l'activation", async () => {
    const site = await seedSite(t);
    const vieux = new Date(NOW.getTime() - 30 * 86_400_000);
    const keys = async (enabledSince: Date) => (await collect({ ...settings, enabledSince }, { now: NOW, since: hoursAgo(12), appUrl: APP })).map((p) => p.key).sort();
    const list = [await drop(site.id, { firstSeenAt: vieux }), await drop(site.id, { firstSeenAt: vieux, severity: "critical" }), await drop(site.id, { firstSeenAt: vieux, kind: "position_drop_batch" })];
    await alert(site.id, { firstSeenAt: vieux }); // les autres types gardent leur fenêtre de 12 h
    expect(await keys(new Date(vieux.getTime() - 1))).toEqual(list.map((a) => a.dedupKey).sort());
    expect(await keys(new Date(vieux.getTime() + 1))).toEqual([]); // créée pendant une coupure volontaire
  });

  it("déjà annoncée il y a longtemps, seule ou dans un message groupé : ne repart jamais, même journal effacé", async () => {
    const site = await seedSite(t);
    const vieux = new Date(NOW.getTime() - 30 * 86_400_000);
    const seule = await drop(site.id, { firstSeenAt: vieux });
    const groupe = [await drop(site.id, { firstSeenAt: vieux }), await drop(site.id, { firstSeenAt: vieux })];
    // Le moteur s'est arrêté juste après l'envoi : rien n'a été noté sur les alertes.
    await log(seule.dedupKey, "SENT", { updatedAt: new Date(vieux.getTime() + 3_600_000) });
    await log(overflowKey(groupe.map((a) => a.id)), "SENT", { updatedAt: new Date(vieux.getTime() + 3_600_000) });
    const moteur = () => collect({ ...settings, enabledSince: new Date(vieux.getTime() - 1) }, { now: NOW, since: hoursAgo(12), appUrl: APP });
    expect(await moteur()).toEqual([]);
    await t.db.prisma.alertLog.deleteMany();
    expect(await moteur()).toEqual([]);
  });

  it("position inchangée (cannibalisation) : aucune variation affichée", async () => {
    const site = await seedSite(t);
    await alert(site.id, { kind: "cannibalisation", severity: "critical", detail: JSON.stringify({ before: 12, after: 12, unit: "place" }) });
    expect((await run())[0].text).not.toMatch(/→|12/);
  });

  it("échec d'envoi après 3 essais : elle ne repart pas pendant toute son attente", async () => {
    const site = await seedSite(t);
    const a = await drop(site.id);
    await log(a.dedupKey, "FAILED", { attempts: 3, updatedAt: hoursAgo(1) });
    await digest(site.id, PLUS_TARD);
    expect((await at(PLUS_TARD)).map((p) => p.key)).toEqual([`seo:digest:${site.id}:2026-10-26`]);
  });

  it("récapitulatifs de plusieurs sites : une seule ligne avec les chiffres de chacun, tous marqués envoyés", async () => {
    const a = await seedSite(t, { name: "A" });
    const b = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    await digest(a.id, NOW);
    await digest(b.id, NOW, "Récapitulatif de la semaine du 26 octobre 2026 : 0 mot-clé dans le top 10, 0 gain, 2 pertes");
    const out = await run();
    expect(out).toHaveLength(1);
    expect(out[0].text.split("\n")[0]).toBe("ℹ️ Récapitulatif de la semaine pour 2 sites : A (3 mots-clés dans le top 10, 1 gain, 0 perte) ; B (0 mot-clé dans le top 10, 0 gain, 2 pertes)");
    await log(out[0].key, "SENT");
    expect(await run()).toEqual([]);
    expect(await t.db.prisma.seoAlert.count({ where: { notifiedAt: null } })).toBe(0);
  });
});

describe("collectSeoAlerts : rappels de tâches et notifications de rapports", () => {
  async function seedAll() {
    const site = await seedSite(t, { name: "Mon Site" });
    const a = await alert(site.id);
    const tomorrow = ymd(new Date(NOW.getTime() + 86_400_000));
    const task = await t.db.prisma.seoTask.create({ data: { siteId: site.id, title: "Réécrire la page", dueDate: tomorrow } });
    const report = await t.db.prisma.seoReport.create({ data: { siteId: site.id, name: "Rapport mensuel", autoSend: false } });
    const reportRun = await t.db.prisma.seoReportRun.create({
      data: { reportId: report.id, siteId: site.id, periodStart: "2026-09-01", periodEnd: "2026-09-30", status: "READY", dedupKey: `auto:${report.id}:2026-09`, createdAt: hoursAgo(1) },
    });
    return { a, task, reportRun };
  }

  it("renvoie les trois sources, avec des clés distinctes (une seule fois chacune)", async () => {
    const { a, task, reportRun } = await seedAll();
    const keys = (await run()).map((p) => p.key);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(keys).toContain(a.dedupKey);
    expect(keys.some((k) => k.startsWith("seo:task_due_soon:") && k.includes(task.id))).toBe(true);
    expect(keys).toContain(`seo:report_ready:${reportRun.id}`);
  });

  it("une panne des rappels n'empêche ni les rapports ni les alertes", async () => {
    const { a, reportRun } = await seedAll();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(t.db.prisma.seoTask, "findMany").mockRejectedValue(new Error("boom"));
    const keys = (await run()).map((p) => p.key);
    expect(keys).toContain(a.dedupKey);
    expect(keys).toContain(`seo:report_ready:${reportRun.id}`);
    expect(keys.some((k) => k.startsWith("seo:task_"))).toBe(false);
  });

  it("une panne des rapports n'empêche ni les rappels ni les alertes", async () => {
    const { a } = await seedAll();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(t.db.prisma.seoReportRun, "findMany").mockRejectedValue(new Error("boom"));
    const keys = (await run()).map((p) => p.key);
    expect(keys).toContain(a.dedupKey);
    expect(keys.some((k) => k.startsWith("seo:task_due_soon:"))).toBe(true);
    expect(keys.some((k) => k.startsWith("seo:report_"))).toBe(false);
  });

  it("pas de double envoi : une clé déjà SENT dans le journal ne revient pas pour les rappels", async () => {
    const { task } = await seedAll();
    const first = (await run()).find((p) => p.key.startsWith("seo:task_due_soon:"))!;
    await log(first.key, "SENT");
    expect((await run()).some((p) => p.key.includes(task.id))).toBe(false);
  });
});

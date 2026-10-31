import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertSettings } from "@/generated/prisma/client";

const collectAutopilotAlerts = vi.hoisted(() => vi.fn());
const sendWhatsApp = vi.hoisted(() => vi.fn());
const getAlertSettings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/autopilote/notifications", () => ({ collectAutopilotAlerts }));
vi.mock("@/lib/seo/alerts/collect", () => ({ collectSeoAlerts: async () => [] }));
vi.mock("@/lib/youtube/alerts", () => ({ collectYoutubeAlerts: async () => [] }));
vi.mock("@/lib/db", () => ({
  prisma: {
    alertLog: { findMany: async () => [], upsert: (a: unknown) => a },
    whatsAppMessage: { count: async () => 0, create: (a: unknown) => a },
    $transaction: async (ops: unknown[]) => ops,
  },
}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_URL: "http://l" }) }));
vi.mock("@/lib/email/accounts", () => ({ readSettings: () => ({}) }));
vi.mock("@/lib/projects", () => ({ listProjects: async () => [] }));
vi.mock("@/lib/alerts/settings", () => ({ getAlertSettings, effectiveRecipient: () => "+2250000000000" }));
vi.mock("@/lib/alerts/whatsapp", () => ({
  readGatewayConfig: () => ({ config: { provider: "factice" } }),
  sendWhatsApp,
  WhatsAppError: class WhatsAppError extends Error {},
}));

import { collectAlerts, runAlerts } from "@/lib/alerts/engine";
import { composeDigest } from "@/lib/alerts/rules";

const OFF = {
  enabled: true,
  quietEnabled: true,
  quietStart: "22:00",
  quietEnd: "07:00",
  alertEmail: false,
  alertBlocked: false,
  alertOverdue: false,
  alertTaskError: false,
  alertVpsOffline: false,
  alertCiFailed: false,
  alertStale: false,
  alertDueSoon: false,
  morningDigest: false,
  alertYoutube: false,
  youtubeWeekly: false,
  alertSeo: false,
  alertAutopilot: false,
  autopilotWeekly: false,
  enabledSince: null,
};
const settings = (over: Partial<typeof OFF>) => ({ ...OFF, ...over }) as unknown as AlertSettings;
const immediate = { key: "seo-autopilot:r1:CI_FAILING:2026-10-31T10:00:00.000Z", kind: "seo-autopilot" as const, text: "🟠 Site — CI\nSuite" };
const weekly = { key: "seo-autopilot-weekly:2026-W44", kind: "seo-autopilot-weekly" as const, text: "🤖 Résumé de la semaine" };

describe("collectAlerts : alertes de l'autopilote", () => {
  beforeEach(() => {
    collectAutopilotAlerts.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("appelle la collecte avec les réglages, la date, la borne et l'adresse", async () => {
    collectAutopilotAlerts.mockResolvedValue([immediate]);
    const s = settings({ alertAutopilot: true });
    const now = new Date("2026-10-31T10:00:00.000Z");
    const out = await collectAlerts(s, now);
    expect(out).toEqual([immediate]);
    expect(collectAutopilotAlerts).toHaveBeenCalledTimes(1);
    const [passed, ctx] = collectAutopilotAlerts.mock.calls[0];
    expect(passed).toBe(s);
    expect(ctx).toMatchObject({ now, appUrl: "http://l" });
    expect(ctx.since).toBeInstanceOf(Date);
  });

  it("l'appelle aussi quand seul le résumé du lundi est actif", async () => {
    collectAutopilotAlerts.mockResolvedValue([weekly]);
    await expect(collectAlerts(settings({ autopilotWeekly: true }), new Date())).resolves.toEqual([weekly]);
  });

  it("ne l'appelle jamais quand les deux interrupteurs sont coupés", async () => {
    await expect(collectAlerts(settings({}), new Date())).resolves.toEqual([]);
    expect(collectAutopilotAlerts).not.toHaveBeenCalled();
  });

  it("avale une panne de la collecte et la journalise", async () => {
    collectAutopilotAlerts.mockRejectedValue(new Error("panne"));
    await expect(collectAlerts(settings({ alertAutopilot: true }), new Date())).resolves.toEqual([]);
    expect(console.error).toHaveBeenCalledWith("[alertes] Autopilote :", "panne");
  });
});

describe("runAlerts : alertes de l'autopilote", () => {
  beforeEach(() => {
    collectAutopilotAlerts.mockReset();
    sendWhatsApp.mockReset();
    sendWhatsApp.mockResolvedValue(undefined);
    getAlertSettings.mockReset();
  });

  it("heures calmes : rien n'est collecté ni envoyé", async () => {
    getAlertSettings.mockResolvedValue(settings({ alertAutopilot: true, autopilotWeekly: true }));
    collectAutopilotAlerts.mockResolvedValue([immediate]);
    const r = await runAlerts(new Date(2026, 9, 31, 23, 30)); // 23 h 30, heure locale
    expect(r).toEqual({ status: "quiet" });
    expect(collectAutopilotAlerts).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it("hors heures calmes : l'alerte part dans un seul message", async () => {
    getAlertSettings.mockResolvedValue(settings({ alertAutopilot: true }));
    collectAutopilotAlerts.mockResolvedValue([immediate]);
    const r = await runAlerts(new Date(2026, 9, 31, 12, 0));
    expect(r).toEqual({ status: "sent", count: 1 });
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    expect(sendWhatsApp.mock.calls[0][1]).toBe(immediate.text);
  });

  it("interrupteur des alertes coupé : aucune alerte immédiate, même si le résumé est actif", async () => {
    getAlertSettings.mockResolvedValue(settings({ alertAutopilot: false, autopilotWeekly: true }));
    collectAutopilotAlerts.mockImplementation(async (s: { alertAutopilot: boolean }) => (s.alertAutopilot ? [immediate] : []));
    const r = await runAlerts(new Date(2026, 9, 31, 12, 0));
    expect(r).toEqual({ status: "idle" });
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it("résumé du lundi coupé : aucun résumé, l'alerte immédiate part seule", async () => {
    getAlertSettings.mockResolvedValue(settings({ alertAutopilot: true, autopilotWeekly: false }));
    collectAutopilotAlerts.mockImplementation(async (s: { autopilotWeekly: boolean }) => (s.autopilotWeekly ? [weekly, immediate] : [immediate]));
    await runAlerts(new Date(2026, 9, 31, 12, 0));
    expect(sendWhatsApp.mock.calls[0][1]).toBe(immediate.text);
  });
});

describe("composeDigest : alertes de l'autopilote", () => {
  it("le résumé du lundi ouvre le message en entier, les alertes suivent sous « À signaler aussi »", () => {
    const text = composeDigest([immediate, { ...immediate, key: "k2", text: "🔴 Autre — déploiement\nDétail" }, weekly], "http://l");
    expect(text.startsWith("🤖 Résumé de la semaine")).toBe(true);
    expect(text).toContain("⚠️ À signaler aussi :");
    expect(text).toContain("• 🟠 Site — CI");
    expect(text).not.toContain("Suite");
  });

  it("plusieurs alertes de l'autopilote : section dédiée et première ligne autonome", () => {
    const youtube = { key: "y", kind: "youtube" as const, text: "📺 vidéo" };
    const text = composeDigest([immediate, youtube], "http://l");
    expect(text).toContain("🤖 Autopilote SEO");
    expect(text).toContain("• 🟠 Site — CI");
  });
});

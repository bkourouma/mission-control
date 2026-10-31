import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertSettings } from "@/generated/prisma/client";

const collectSeoAlerts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/alerts/collect", () => ({ collectSeoAlerts }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/seo/autopilote/notifications", () => ({ collectAutopilotAlerts: async () => [] }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_URL: "http://l" }) }));
vi.mock("@/lib/email/accounts", () => ({ readSettings: () => ({}) }));
vi.mock("@/lib/projects", () => ({ listProjects: async () => [] }));
vi.mock("@/lib/youtube/alerts", () => ({ collectYoutubeAlerts: async () => [] }));

import { collectAlerts } from "@/lib/alerts/engine";

const OFF = {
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
  enabledSince: null,
};
const settings = (alertSeo: boolean) => ({ ...OFF, alertSeo }) as unknown as AlertSettings;
const pending = { key: "seo:1", kind: "seo" as const, text: "Chute de position" };

describe("collectAlerts : alertes SEO", () => {
  beforeEach(() => {
    collectSeoAlerts.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("appelle la collecte SEO et ajoute ses alertes quand l'interrupteur est actif", async () => {
    collectSeoAlerts.mockResolvedValue([pending]);
    const out = await collectAlerts(settings(true), new Date());
    expect(collectSeoAlerts).toHaveBeenCalledTimes(1);
    expect(out).toEqual([pending]);
  });

  it("ne l'appelle jamais quand l'interrupteur est coupé", async () => {
    const out = await collectAlerts(settings(false), new Date());
    expect(collectSeoAlerts).not.toHaveBeenCalled();
    expect(out).toEqual([]);
  });

  it("avale une panne de la collecte SEO", async () => {
    collectSeoAlerts.mockRejectedValue(new Error("panne"));
    await expect(collectAlerts(settings(true), new Date())).resolves.toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import type { AlertSettings } from "@/generated/prisma/client";
import { collectSeoAlerts } from "@/lib/seo/alerts/collect";
import { seoPageProbeTick } from "@/lib/seo/alerts/probe-tick";
import { seoAlertsTick } from "@/lib/seo/alerts/tick";
import { seoReportsTick } from "@/lib/seo/reports/tick";

describe("alertes SEO : socle", () => {
  it("collectSeoAlerts ne renvoie rien tant que les règles ne sont pas branchées", async () => {
    const r = await collectSeoAlerts({ alertSeo: true } as AlertSettings, { now: new Date(), appUrl: "http://l" });
    expect(r).toEqual([]);
  });
  it("les trois tours du worker ne traitent rien", async () => {
    expect(await seoAlertsTick()).toBe(0);
    expect(await seoPageProbeTick()).toBe(0);
    expect(await seoReportsTick()).toBe(0);
  });
});

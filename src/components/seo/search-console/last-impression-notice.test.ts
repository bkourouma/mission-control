import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { lastImpressionNotice } from "@/lib/seo/indexation/last-impression";
import { LastImpressionNotice } from "./last-impression-notice";

describe("LastImpressionNotice (écran Search Console)", () => {
  it("affiche la dernière impression enregistrée et un lien vers la vérification d'indexation", () => {
    const notice = lastImpressionNotice({
      lastImpressionDay: "2026-10-26",
      collectedTo: "2026-12-03",
      lastSuccessAt: "2026-12-05T09:00:00.000Z",
      hasAnyData: true,
      today: "2026-12-05",
      now: new Date("2026-12-05T10:00:00.000Z"),
    });
    expect(notice).not.toBeNull();
    const html = renderToStaticMarkup(createElement(LastImpressionNotice, { siteId: "s1", notice: notice! }));
    expect(html).toContain("Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours)");
    expect(html).toContain('href="/seo/operations?site=s1#indexation"');
    expect(html).toContain("Vérifier l&#x27;indexation");
  });
});

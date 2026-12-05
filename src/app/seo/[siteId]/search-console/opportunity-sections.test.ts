import { renderToStaticMarkup } from "react-dom/server";
import { notFound } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrandFilter } from "@/lib/seo/gsc-brand";
import type { ResolvedPeriod } from "@/lib/seo/types";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const reads = vi.hoisted(() => ({ striking: vi.fn(), cannibal: vi.fn(), decline: vi.fn() }));
vi.mock("@/lib/seo/gsc-opportunities-queries", () => ({ getStrikingDistance: reads.striking, getCannibalization: reads.cannibal, getDecliningPages: reads.decline }));

import { CannibalSection, DeclineSection, StrikingSection } from "./opportunity-sections";

const period = { previous: null, current: { from: "2026-11-01", to: "2026-11-28" } } as unknown as ResolvedPeriod;
const brand: BrandFilter = { mode: "nonbrand", terms: ["marque"] };

afterEach(() => {
  vi.restoreAllMocks();
  Object.values(reads).forEach((m) => m.mockReset());
});

describe("sections d'opportunités", () => {
  it("À portée de main : lignes, phrase de courbe, lien d'optimisation, filtre de marque transmis", async () => {
    reads.striking.mockResolvedValue({
      curveSource: "site",
      rows: [{ query: "riz", page: "https://x.com/a", clicks: 2, impressions: 250, ctr: 0.008, position: 6, expectedClicks: 25, gain: 23 }],
    });
    const html = renderToStaticMarkup((await StrikingSection({ siteId: "s", period, brand })) as never);
    expect(html).toContain("courbe de clics mesurée sur votre site");
    expect(html).toContain("riz");
    expect(html).toContain("/seo/s/redaction/optimiser?url=https%3A%2F%2Fx.com%2Fa&amp;motcle=riz");
    expect(reads.striking.mock.calls[0][1]).toEqual(period.current);
    expect(reads.striking.mock.calls[0][2].queryFilter).not.toBeNull();
  });

  it("À portée de main vide : message explicite et lien désactivé absent", async () => {
    reads.striking.mockResolvedValue({ curveSource: "standard", rows: [] });
    const html = renderToStaticMarkup((await StrikingSection({ siteId: "s", period, brand: { mode: "all", terms: [] } })) as never);
    expect(html).toContain("Aucune requête entre la 4e et la 20e position avec au moins 50 impressions sur cette période.");
    expect(html).toContain("courbe moyenne du marché");
    expect(reads.striking.mock.calls[0][2].queryFilter).toBeNull();
  });

  it("Cannibalisation : répartition par page et raison", async () => {
    reads.cannibal.mockResolvedValue([
      {
        query: "riz",
        clicks: 10,
        impressions: 200,
        position: 5,
        pages: [
          { page: "https://x.com/a", clicks: 3, impressions: 120, share: 0.6, position: 5 },
          { page: "https://x.com/b", clicks: 7, impressions: 80, share: 0.4, position: 8 },
        ],
        preferredPage: "https://x.com/b",
        preferredReason: "clicks",
      },
    ]);
    const html = renderToStaticMarkup((await CannibalSection({ siteId: "s", period, brand })) as never);
    expect(html).toContain("2 pages en concurrence");
    expect(html).toContain("plus de clics");
    expect(html).toContain("Exporter en CSV");
    expect(html).toContain("url=https%3A%2F%2Fx.com%2Fb");
  });

  it("Déclin : fenêtres, seuils, historique insuffisant, aucune donnée", async () => {
    const windows = { current: { from: "2026-09-03", to: "2026-12-01" }, previous: { from: "2026-06-05", to: "2026-09-02" }, yearAgo: null };
    reads.decline.mockResolvedValue({
      windows,
      rows: [
        {
          page: "https://x.com/p1",
          clicks: 20,
          impressions: 500,
          position: 5,
          previousClicks: 60,
          previousImpressions: 600,
          previousPosition: 5,
          yearAgoClicks: null,
          clicks28: 5,
          impressions28: 100,
          position28: 4,
          delta: -40,
          change: -2 / 3,
          yearAgoChange: null,
          losses: [{ query: "q1", clicks: 10, previousClicks: 40, delta: -30 }],
        },
      ],
    });
    const html = renderToStaticMarkup((await DeclineSection({ siteId: "s" })) as never);
    expect(html).toContain("historique insuffisant");
    expect(html).toContain("q1 (\u221230)");
    expect(html).toContain("3 sept. – 1 déc. 2026");
    expect(html).toContain("motcle=q1");
    reads.decline.mockResolvedValue({ windows: null, rows: [] });
    expect(renderToStaticMarkup((await DeclineSection({ siteId: "s" })) as never)).toContain("Pas encore assez de données Search Console pour comparer deux périodes de 90 jours.");
  });

  it("une lecture qui échoue donne un encart sans fuite ; les erreurs de flux Next sont relancées", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reads.striking.mockRejectedValue(new Error("SELECT secret"));
    reads.cannibal.mockRejectedValue(new Error("boom"));
    reads.decline.mockRejectedValue(new TypeError("boom"));
    for (const node of [await StrikingSection({ siteId: "s", period, brand }), await CannibalSection({ siteId: "s", period, brand }), await DeclineSection({ siteId: "s" })]) {
      const html = renderToStaticMarkup(node as never);
      expect(html).toContain('role="alert"');
      expect(html).toContain("Impossible de charger cette section");
      expect(html).not.toContain("secret");
    }
    expect(log).toHaveBeenCalledTimes(3);
    reads.decline.mockImplementation(() => {
      notFound();
    });
    await expect(DeclineSection({ siteId: "s" })).rejects.toBeDefined();
  });
});

describe("DeclineSection et filtre de marque", () => {
  it("affiche la phrase d'avertissement seulement quand « Marque » ou « Hors marque » est actif", async () => {
    const { DECLINE_BRAND_NOTE } = await import("./opportunity-sections");
    reads.decline.mockResolvedValue({ windows: null, rows: [] });
    const filtered = renderToStaticMarkup((await DeclineSection({ siteId: "s", brand: { mode: "brand", terms: ["immotopia"] } })) as never);
    expect(filtered).toContain(DECLINE_BRAND_NOTE.replace("'", "&#x27;"));
    const all = renderToStaticMarkup((await DeclineSection({ siteId: "s", brand: { mode: "all", terms: ["immotopia"] } })) as never);
    expect(all).not.toContain("le filtre de marque ne s");
  });
});

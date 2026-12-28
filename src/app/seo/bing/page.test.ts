import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({ getBingAllSites: vi.fn(), getBingSiteView: vi.fn() }));
vi.mock("@/lib/seo/bing/read", () => read);
vi.mock("@/lib/db", () => ({ prisma: { site: { findUnique: async () => ({ id: "s1" }) } } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), notFound: () => {} }));

import SeoBingPage from "../[siteId]/bing/page";
import SeoBingAllPage from "./page";

const site = { id: "s1", name: "Démo", totals: { clicks: 0, impressions: 0 }, inIndex: null, googleClicks: null, urgent: 0, important: 0, state: { status: "no-site", error: null } };

describe("pages Bing", () => {
  it.each([
    [1, "Total de votre site sur 28 jours.", "Ouvrez le site pour le détail."],
    [2, "Total des 2 sites sur 28 jours.", "Ouvrez chaque site pour le détail."],
  ])("tous les sites : accord avec %i site(s)", async (count, help, action) => {
    read.getBingAllSites.mockResolvedValue({ configured: true, sites: Array.from({ length: count }, (_, i) => ({ ...site, id: `s${i}`, clicksChange: null })) });
    const h = renderToStaticMarkup(await SeoBingAllPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
    expect(h).toContain(help);
    expect(h).toContain(action);
    expect(h).not.toContain("des 1 sites");
  });

  it("clé refusée (message réel de src/lib/bing/client.ts) : pas de nom de variable à l'écran", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = "Bing a refusé la clé d'API : vérifiez BING_WEBMASTER_API_KEY (Bing Webmaster Tools → Paramètres → Accès API ; une clé régénérée remplace l'ancienne).";
    read.getBingSiteView.mockResolvedValue({
      domain: "exemple.ci",
      configured: false,
      archived: false,
      state: { status: "error", error, lastSuccessAt: null, siteUrl: null, visibleSites: [] },
      advice: [],
      feeds: [],
      quota: { daily: null, monthly: null },
    });
    const h = renderToStaticMarkup(await SeoBingPage({ params: Promise.resolve({ siteId: "s1" }), searchParams: Promise.resolve({}) }));
    expect(h).toContain("La dernière collecte a échoué");
    expect(h).toContain("Le service a refusé la connexion.");
    expect(h).not.toContain("BING_WEBMASTER_API_KEY");
    warn.mockRestore();
  });
});

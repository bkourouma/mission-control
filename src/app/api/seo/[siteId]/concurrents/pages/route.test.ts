import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { PagesCheckRefusal } from "@/lib/seo/competitors-pages-logic";

// Services et lecture du site simulés : la route elle-même (codes, en-têtes, forme) est seule testée ici.
const loadKeywordSite = vi.fn();
const loadCompetitorNewPages = vi.fn();
const checkCompetitorSitemapOnDemand = vi.fn();
vi.mock("@/lib/seo/keywords-research/route-helpers", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/keywords-research/route-helpers")>();
  return { ...original, loadKeywordSite: (...a: unknown[]) => loadKeywordSite(...a) };
});
vi.mock("@/lib/seo/competitors-pages", () => ({
  loadCompetitorNewPages: (...a: unknown[]) => loadCompetitorNewPages(...a),
  checkCompetitorSitemapOnDemand: (...a: unknown[]) => checkCompetitorSitemapOnDemand(...a),
}));

import { GET, POST } from "./route";

const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;
const url = "http://localhost/api/seo/s1/concurrents/pages";
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

const result = { competitorId: "c1", domain: "rival.com", status: "ok", reason: null, urlsRead: 3, newPages: 1, baseline: false, truncated: false, checkedAt: "2026-12-05T10:00:00.000Z" };

beforeEach(() => {
  vi.clearAllMocks();
  loadKeywordSite.mockResolvedValue({ id: "s1" });
});

describe("GET /concurrents/pages", () => {
  it("renvoie le rapport, sans mise en cache", async () => {
    const body = { siteId: "s1", siteArchived: false, days: 30, competitors: [] };
    loadCompetitorNewPages.mockResolvedValue(body);
    const res = await GET(new Request(url), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(body);
    expect(loadCompetitorNewPages).toHaveBeenCalledWith("s1");
  });

  it("404 si le site est inconnu, ou s'il disparaît entre les deux lectures", async () => {
    loadKeywordSite.mockRejectedValueOnce(new HttpError(404, "Site introuvable."));
    expect((await GET(new Request(url), ctx)).status).toBe(404);
    expect(loadCompetitorNewPages).not.toHaveBeenCalled();
    loadCompetitorNewPages.mockResolvedValue(null);
    expect((await GET(new Request(url), ctx)).status).toBe(404);
  });
});

describe("POST /concurrents/pages (Vérifier maintenant)", () => {
  it("lance le contrôle et renvoie le résultat avec un message lisible", async () => {
    checkCompetitorSitemapOnDemand.mockResolvedValue(result);
    const res = await POST(post({ competitorId: "c1" }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(json.result).toEqual(result);
    expect(json.message).toBe("rival.com : 1 nouvelle page détectée (3 pages lues).");
    expect(checkCompetitorSitemapOnDemand).toHaveBeenCalledWith({ siteId: "s1", competitorId: "c1" });
    expect(loadKeywordSite).toHaveBeenCalledWith("s1", { write: true });
  });

  it("un échec réseau du concurrent reste une réponse 200 (statut error)", async () => {
    checkCompetitorSitemapOnDemand.mockResolvedValue({ ...result, status: "error", reason: "délai dépassé", urlsRead: 0, newPages: 0 });
    const res = await POST(post({ competitorId: "c1" }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("rival.com : Le sitemap n'a pas pu être lu (délai dépassé) : nouvel essai au prochain contrôle.");
  });

  it("429 avec Retry-After si le concurrent a été vérifié il y a moins de 10 minutes", async () => {
    checkCompetitorSitemapOnDemand.mockRejectedValue(new PagesCheckRefusal("too_soon", "Réessayez dans 6 minutes.", 360));
    const res = await POST(post({ competitorId: "c1" }), ctx);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("360");
    expect(await res.json()).toEqual({ error: "Réessayez dans 6 minutes.", code: "too_soon" });
  });

  it("409 si un contrôle est déjà en cours, 409 si le site est archivé", async () => {
    checkCompetitorSitemapOnDemand.mockRejectedValueOnce(new PagesCheckRefusal("already_running", "Déjà en cours."));
    const running = await POST(post({ competitorId: "c1" }), ctx);
    expect(running.status).toBe(409);
    expect((await running.json()).code).toBe("already_running");
    checkCompetitorSitemapOnDemand.mockRejectedValueOnce(new PagesCheckRefusal("site_archived", "Archivé."));
    expect((await POST(post({ competitorId: "c1" }), ctx)).status).toBe(409);
    // Le site archivé est aussi refusé en amont par la lecture du site.
    loadKeywordSite.mockRejectedValueOnce(new HttpError(409, "Ce site est archivé."));
    const early = await POST(post({ competitorId: "c1" }), ctx);
    expect(early.status).toBe(409);
    expect(checkCompetitorSitemapOnDemand).toHaveBeenCalledTimes(2);
  });

  it("404 si le concurrent est inconnu", async () => {
    checkCompetitorSitemapOnDemand.mockRejectedValue(new PagesCheckRefusal("not_found", "Concurrent introuvable pour ce site."));
    const res = await POST(post({ competitorId: "zzz" }), ctx);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Concurrent introuvable pour ce site.");
  });

  it("400 si le corps est invalide", async () => {
    expect((await POST(post({}), ctx)).status).toBe(400);
    expect((await POST(post({ competitorId: "" }), ctx)).status).toBe(400);
    expect((await POST(post("pas du json"), ctx)).status).toBe(400);
    expect(checkCompetitorSitemapOnDemand).not.toHaveBeenCalled();
  });
});

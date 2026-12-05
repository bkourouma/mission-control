import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

// Service et lecture du site simulés : la route elle-même (404, en-têtes, forme) est seule testée ici.
const loadKeywordSite = vi.fn();
const loadCompetitorHistory = vi.fn();
vi.mock("@/lib/seo/keywords-research/route-helpers", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/keywords-research/route-helpers")>();
  return { ...original, loadKeywordSite: (...a: unknown[]) => loadKeywordSite(...a) };
});
const isAuto = vi.fn();
vi.mock("@/lib/seo/competitors-history", () => ({
  loadCompetitorHistory: (...a: unknown[]) => loadCompetitorHistory(...a),
  isCompetitorHistoryAutoEnabled: () => isAuto(),
}));

import { GET } from "./route";

const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;
const req = () => new Request("http://localhost/api/seo/s1/concurrents/historique");

beforeEach(() => {
  vi.clearAllMocks();
  loadKeywordSite.mockResolvedValue({ id: "s1" });
  isAuto.mockReturnValue(false);
});

describe("GET /concurrents/historique", () => {
  it("renvoie les séries, sans mise en cache", async () => {
    const body = { site: { id: "s1", domain: "site.com" }, domains: [{ domain: "site.com", isSite: true, points: [], hasTrend: false }], hasAny: false };
    loadCompetitorHistory.mockResolvedValue(body);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ...body, autoRefresh: false });
    expect(loadCompetitorHistory).toHaveBeenCalledWith("s1");
  });

  it("indique que le relevé automatique est activé quand il l'est", async () => {
    loadCompetitorHistory.mockResolvedValue({ site: { id: "s1", domain: "site.com" }, domains: [], hasAny: false });
    isAuto.mockReturnValue(true);
    expect((await (await GET(req(), ctx)).json()).autoRefresh).toBe(true);
  });

  it("404 si le site est inconnu, sans lire l'historique", async () => {
    loadKeywordSite.mockRejectedValue(new HttpError(404, "Site introuvable."));
    const res = await GET(req(), ctx);
    expect(res.status).toBe(404);
    expect(loadCompetitorHistory).not.toHaveBeenCalled();
  });

  it("404 si le site disparaît entre les deux lectures", async () => {
    loadCompetitorHistory.mockResolvedValue(null);
    expect((await GET(req(), ctx)).status).toBe(404);
  });
});

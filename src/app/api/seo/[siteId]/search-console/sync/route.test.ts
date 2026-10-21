import { beforeEach, describe, expect, it, vi } from "vitest";

const requestGscSync = vi.fn();
const getGscSyncState = vi.fn();
const findUnique = vi.fn();

vi.mock("@/lib/seo/gsc-import", () => ({ requestGscSync: (...a: unknown[]) => requestGscSync(...a) }));
vi.mock("@/lib/seo/gsc-queries", () => ({ getGscSyncState: (...a: unknown[]) => getGscSyncState(...a) }));
vi.mock("@/lib/db", () => ({ prisma: { site: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { GET, POST } from "./route";

const URL_SYNC = "http://localhost/api/seo/s1/search-console/sync";
// Les handlers sont appelés directement : le contexte de route n'a besoin que de `params` (promesse).
const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /search-console/sync", () => {
  it("202 avec l'identifiant de la collecte quand elle démarre", async () => {
    requestGscSync.mockResolvedValue({ started: true, runId: "run-1", reason: null });
    const res = await POST(new Request(URL_SYNC, { method: "POST" }), ctx);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ started: true, runId: "run-1" });
    expect(requestGscSync).toHaveBeenCalledWith("s1");
  });

  it.each([
    ["not-found", 404, "Site introuvable."],
    ["archived", 400, "Ce site est archivé : plus aucune mise à jour n'est faite."],
    ["no-property", 400, "Aucune propriété Search Console n'est configurée pour ce site : renseignez-la dans les paramètres."],
    ["not-configured", 503, "Search Console n'est pas configuré sur le serveur (GSC_CREDENTIALS manquant)."],
    ["already-running", 409, "Une collecte Search Console est déjà en cours pour ce site."],
  ])("refus %s → %i", async (reason, status, message) => {
    requestGscSync.mockResolvedValue({ started: false, runId: null, reason });
    const res = await POST(new Request(URL_SYNC, { method: "POST" }), ctx);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: message });
  });
});

describe("GET /search-console/sync", () => {
  it("200 avec l'état de collecte, sans cache", async () => {
    const state = { siteId: "s1", running: false };
    findUnique.mockResolvedValue({ id: "s1" });
    getGscSyncState.mockResolvedValue(state);
    const res = await GET(new Request(URL_SYNC), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(state);
    expect(getGscSyncState).toHaveBeenCalledWith("s1");
  });

  it("404 pour un site inconnu, sans lire l'état", async () => {
    findUnique.mockResolvedValue(null);
    const res = await GET(new Request(URL_SYNC), ctx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Site introuvable." });
    expect(getGscSyncState).not.toHaveBeenCalled();
  });
});

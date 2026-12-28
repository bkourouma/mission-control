import { describe, expect, it, vi } from "vitest";
import { createPageOriginalityApi, PageOriginalityApiError, pageOriginalityBasePath, parseResponse } from "./api-source";
import * as M from "@/components/seo/writing/server-messages.fixtures";
import { response, scan } from "./fixtures";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("createPageOriginalityApi", () => {
  it("latest : GET avec tri, parse la réponse", async () => {
    const fetchImpl = vi.fn(async () => json(response()));
    const api = createPageOriginalityApi("site 1", fetchImpl);
    const r = await api.latest();
    expect(fetchImpl).toHaveBeenCalledWith("/api/seo/site%201/originalite-pages?sort=score&order=asc&limit=100", expect.objectContaining({ method: "GET" }));
    expect(r.items).toHaveLength(4);
    expect(r.history).toHaveLength(2);
    expect(r.scan?.status).toBe("DONE");
  });

  it("scan : route d'un scan précis", async () => {
    const fetchImpl = vi.fn(async () => json(response()));
    await createPageOriginalityApi("s", fetchImpl).scan("a/b");
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe("/api/seo/s/originalite-pages/a%2Fb?sort=score&order=asc&limit=100");
  });

  it("aucun scan : scan null et items vides", async () => {
    const r = await createPageOriginalityApi("s", async () => json({ scan: null, items: [], total: 0, history: [] })).latest();
    expect(r).toEqual({ scan: null, items: [], total: 0, history: [] });
  });

  it("start : POST, renvoie le scan", async () => {
    const fetchImpl = vi.fn(async () => json({ scan: scan({ status: "RUNNING" }) }, 202));
    const r = await createPageOriginalityApi("s", fetchImpl).start();
    expect(fetchImpl).toHaveBeenCalledWith(pageOriginalityBasePath("s"), expect.objectContaining({ method: "POST" }));
    expect(r.scan.status).toBe("RUNNING");
  });

  it("cancel : POST sur /annuler", async () => {
    const fetchImpl = vi.fn(async () => json({ scan: scan({ status: "CANCELED" }) }));
    const r = await createPageOriginalityApi("s", fetchImpl).cancel("sc1");
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe("/api/seo/s/originalite-pages/sc1/annuler");
    expect(r.scan.status).toBe("CANCELED");
  });

  it("409 : code et message du serveur conservés", async () => {
    const api = createPageOriginalityApi("s", async () => json({ error: "Une analyse est déjà en cours.", code: "scan_running" }, 409));
    const e = await api.start().catch((x) => x);
    expect(e).toBeInstanceOf(PageOriginalityApiError);
    expect(e.status).toBe(409);
    expect(e.code).toBe("scan_running");
    expect(e.message).toBe("Une analyse est déjà en cours.");
  });

  it("409 no_pages : message français fixe", async () => {
    const e = await createPageOriginalityApi("s", async () => json({ error: "no pages", code: "no_pages" }, 409)).start().catch((x) => x);
    expect(e.message).toBe("Aucune page publiée à analyser : lancez d'abord un audit du site.");
  });

  it("404 sans message : repli en français", async () => {
    const e = await createPageOriginalityApi("s", async () => json({}, 404)).latest().catch((x) => x);
    expect(e.status).toBe(404);
    expect(e.message).toContain("introuvable");
  });

  it("erreur non JSON : repli selon le statut", async () => {
    const e = await createPageOriginalityApi("s", async () => new Response("<html>", { status: 500 })).latest().catch((x) => x);
    expect(e.message).toContain("erreur");
  });

  it("message technique du serveur : la cause n'est nommée que si le serveur la dit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const shown = async (error: string, status = 502) => (await createPageOriginalityApi("s", async () => json({ error }, status)).start().catch((x) => x)).message as string;
    for (const m of [...M.UNKNOWN_REQUEST, ...M.UNEXPECTED]) expect(await shown(m), m).toBe("Une erreur est survenue. Réessayez dans un instant.");
    for (const m of M.NOT_CONFIGURED) expect(await shown(m, 503), m).toContain("pas encore activée");
    for (const m of M.REFUSED_AI) expect(await shown(m), m).toContain("est refusée");
    for (const m of M.CREDIT_AI) expect(await shown(m, 402), m).toContain("crédit");
    warn.mockRestore();
  });

  it("réponse de succès illisible", async () => {
    const e = await createPageOriginalityApi("s", async () => new Response("pas du json", { status: 200 })).latest().catch((x) => x);
    expect(e).toBeInstanceOf(PageOriginalityApiError);
    expect(e.code).toBe("bad_response");
  });

  it("start : réponse sans scan valide", async () => {
    const e = await createPageOriginalityApi("s", async () => json({ scan: { id: 3 } }, 202)).start().catch((x) => x);
    expect(e.code).toBe("bad_response");
  });

  it("réseau coupé", async () => {
    const e = await createPageOriginalityApi("s", async () => {
      throw new TypeError("fetch failed");
    })
      .latest()
      .catch((x) => x);
    expect(e.code).toBe("network");
    expect(e.message).toContain("Connexion impossible");
  });
});

describe("parseResponse défensif", () => {
  it("ignore les éléments invalides et complète les champs manquants", () => {
    const r = parseResponse({
      scan: { id: "x", status: "RUNNING" },
      items: [null, { id: "1" }, { id: "2", url: "https://a.ci", score: 50, duplicates: [{ kind: "?" }, { kind: "PAGE", url: "https://b.ci" }] }],
      history: ["x", { id: "h", status: "BIZARRE" }, { id: "h2", status: "DONE", origin: "sitemap" }],
    });
    expect(r.scan).toMatchObject({ id: "x", status: "RUNNING", origin: "audit", pagesPlanned: 0, error: null });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ id: "2", title: null, wordCount: 0, score: 50, level: null, readError: null });
    expect(r.items[0]!.duplicates).toEqual([{ kind: "PAGE", url: "https://b.ci", documentId: null, label: "https://b.ci", sharedWordCount: 0, ratio: 0 }]);
    expect(r.history.map((h) => h.id)).toEqual(["h2"]);
    expect(r.total).toBe(1);
  });
  it("rejette un corps qui n'est pas un objet", () => {
    expect(() => parseResponse(null)).toThrow(PageOriginalityApiError);
    expect(() => parseResponse([])).toThrow(PageOriginalityApiError);
  });
});

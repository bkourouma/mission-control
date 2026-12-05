import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { emptyBrief, type SiteWritingProfile } from "@/lib/seo/writing/types";

const navigation = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock("@/lib/navigate", () => navigation);

import { NETWORK_ERROR_MESSAGE, createRemoteWritingApi, fileNameFromDisposition, parseBrief, parseInternalLinks, parseProfile, parseProposals, unwrap } from "./writing-api";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const sseResponse = (events: unknown[], raw = "") =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + raw, { headers: { "content-type": "text/event-stream; charset=utf-8" } });

const DOC = { id: "d1", keyword: "audit seo", title: "Titre" };
const BASE = "/api/seo/s/redaction";

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit | undefined];
  return { url, init: init ?? {}, body: init?.body ? JSON.parse(init.body as string) : undefined };
}

async function collect(iterable: AsyncIterable<string>) {
  const out: string[] = [];
  for await (const part of iterable) out.push(part);
  return out;
}

beforeEach(() => navigation.hardNavigate.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("fonctions pures", () => {
  it("déballe une réponse enveloppée ou nue", () => {
    expect(unwrap({ document: { id: 1 } }, "document")).toEqual({ id: 1 });
    expect(unwrap({ id: 1 }, "document")).toEqual({ id: 1 });
    expect(unwrap([1], "documents")).toEqual([1]);
  });

  it("lit la fiche et rend une fiche vide si elle est absente", () => {
    expect(parseProfile({ profile: null }).tone).toBe(3);
    expect(parseProfile({ profile: { activity: "Agence", audience: "", tone: 4, avoidWords: [], instructions: "" }, exists: true, updatedAt: "2026-10-22" }).activity).toBe("Agence");
    expect(() => parseProfile({ profile: { tone: 9 } })).toThrow(ApiError);
    expect(() => parseProfile("x")).toThrow("Réponse inattendue du serveur.");
  });

  it("complète un brief partiel et refuse une valeur qui n'est pas un objet", () => {
    expect(parseBrief({ brief: { keyword: "a" } }).wordCount.target).toBe(900);
    expect(() => parseBrief({ brief: 3 })).toThrow(ApiError);
  });

  it("garde titres et descriptions de la réponse des titres, et refuse le reste", () => {
    expect(parseProposals({ titles: [{ text: "a" }], descriptions: [], costUsd: 0.01, model: "m" })).toEqual({ titles: [{ text: "a" }], descriptions: [] });
    expect(() => parseProposals({ titles: "non", descriptions: [] })).toThrow(ApiError);
  });

  it("lit le nom de fichier de l'en-tête", () => {
    expect(fileNameFromDisposition(`attachment; filename="a.docx"; filename*=UTF-8''%C3%A9t%C3%A9.docx`)).toBe("été.docx");
    expect(fileNameFromDisposition('attachment; filename="audit-seo.html"')).toBe("audit-seo.html");
    expect(fileNameFromDisposition(null)).toBeNull();
  });
});

describe("fiche du site", () => {
  it("lit (GET) et enregistre (PUT) la fiche sous fiche-site", async () => {
    const profile: SiteWritingProfile = { activity: "A", audience: "B", tone: 4, avoidWords: ["x"], instructions: "" };
    const fetchMock = stubFetch(json({ profile, exists: true, updatedAt: "2026-10-22T10:00:00.000Z" }), json({ profile, exists: true, updatedAt: null }));
    const remote = createRemoteWritingApi("site 1");
    expect(await remote.getProfile()).toEqual(profile);
    expect(await remote.saveProfile(profile)).toEqual(profile);
    expect(lastCall(fetchMock, 0).url).toBe("/api/seo/site%201/redaction/fiche-site");
    expect(lastCall(fetchMock, 0).init.method).toBeUndefined();
    expect(lastCall(fetchMock, 1).url).toBe("/api/seo/site%201/redaction/fiche-site");
    expect(lastCall(fetchMock, 1).init.method).toBe("PUT");
    expect(lastCall(fetchMock, 1).body).toEqual(profile);
  });

  it("une fiche non encore enregistrée est lue comme une fiche vide", async () => {
    stubFetch(json({ profile: { activity: "", audience: "", tone: 3, avoidWords: [], instructions: "" }, exists: false, updatedAt: null }));
    expect((await createRemoteWritingApi("s").getProfile()).tone).toBe(3);
  });
});

describe("documents", () => {
  it("liste, crée, lit, modifie et supprime sous documents", async () => {
    const fetchMock = stubFetch(
      json({ documents: [DOC] }),
      json({ document: DOC }, 201),
      json({ document: DOC }),
      json({ document: DOC }),
      json({ ok: true }),
    );
    const remote = createRemoteWritingApi("s");
    expect(await remote.listDocuments()).toEqual([DOC]);
    expect(await remote.createDocument({ keyword: "audit seo" })).toEqual(DOC);
    expect(await remote.getDocument("d/1")).toEqual(DOC);
    expect(await remote.updateDocument("d1", { title: "Nouveau" })).toEqual(DOC);
    await expect(remote.deleteDocument("d1")).resolves.toBeUndefined();

    expect(lastCall(fetchMock, 0).url).toBe(`${BASE}/documents`);
    expect(lastCall(fetchMock, 1).url).toBe(`${BASE}/documents`);
    expect(lastCall(fetchMock, 1).init.method).toBe("POST");
    expect(lastCall(fetchMock, 1).body).toEqual({ keyword: "audit seo" });
    expect(lastCall(fetchMock, 2).url).toBe(`${BASE}/documents/d%2F1`);
    expect(lastCall(fetchMock, 3).url).toBe(`${BASE}/documents/d1`);
    expect(lastCall(fetchMock, 3).init.method).toBe("PATCH");
    expect(lastCall(fetchMock, 3).body).toEqual({ title: "Nouveau" });
    expect(lastCall(fetchMock, 4).url).toBe(`${BASE}/documents/d1`);
    expect(lastCall(fetchMock, 4).init.method).toBe("DELETE");
  });

  it("accepte aussi une liste nue ou un document nu", async () => {
    stubFetch(json([DOC]), json(DOC));
    const remote = createRemoteWritingApi("s");
    expect(await remote.listDocuments()).toEqual([DOC]);
    expect(await remote.getDocument("d1")).toEqual(DOC);
  });

  it("refuse une réponse de liste inattendue", async () => {
    stubFetch(json({ documents: "non" }));
    await expect(createRemoteWritingApi("s").listDocuments()).rejects.toMatchObject({ status: 502 });
  });

  it.each([
    ["200 à corps vide", () => new Response("", { status: 200 })],
    ["204", () => new Response(null, { status: 204 })],
    ["200 avec { ok }", () => json({ ok: true })],
  ])("la suppression accepte un %s", async (_nom, make) => {
    stubFetch(make());
    await expect(createRemoteWritingApi("s").deleteDocument("d1")).resolves.toBeUndefined();
  });

  it("la suppression signale un 404 avec le message du serveur", async () => {
    stubFetch(json({ error: "Document introuvable." }, 404));
    await expect(createRemoteWritingApi("s").deleteDocument("d1")).rejects.toMatchObject({ status: 404, message: "Document introuvable." });
  });
});

describe("versions", () => {
  const summary = { id: "v1", documentId: "d1", kind: "MANUAL_SAVE", label: "Ma version", title: "T", wordCount: 1, createdAt: "2026-10-22T10:00:00.000Z" };

  it("liste (versions)", async () => {
    const fetchMock = stubFetch(json({ versions: [summary] }));
    expect(await createRemoteWritingApi("s").listVersions("d1")).toEqual([summary]);
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/versions`);
  });

  it("enregistre : POST, et rend la version avec le contenu envoyé (le serveur n'en renvoie pas)", async () => {
    const fetchMock = stubFetch(json({ document: DOC, version: summary }, 201));
    const request = { kind: "MANUAL_SAVE", label: "Ma version", title: "T", content: "<p>a</p>" } as const;
    const version = await createRemoteWritingApi("s").saveVersion("d1", request);
    expect(version).toEqual({ id: "v1", documentId: "d1", kind: "MANUAL_SAVE", label: "Ma version", title: "T", content: "<p>a</p>", createdAt: summary.createdAt });
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/versions`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual(request);
  });

  it("lit une version ({ version })", async () => {
    const full = { ...summary, content: "<p>a</p>" };
    const fetchMock = stubFetch(json({ version: full }));
    expect(await createRemoteWritingApi("s").getVersion("d1", "v 1")).toEqual(full);
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/versions/v%201`);
  });

  it("restaure : POST sur restaurer, rend le document de { document, version }", async () => {
    const fetchMock = stubFetch(json({ document: DOC, version: summary }));
    expect(await createRemoteWritingApi("s").restoreVersion("d1", "v1")).toEqual(DOC);
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/versions/v1/restaurer`);
    expect(call.init.method).toBe("POST");
  });
});

describe("brief, titres, optimisation", () => {
  it("construit le brief : POST documents/{id}/brief, signal transmis, enveloppe { brief }", async () => {
    const fetchMock = stubFetch(
      json({ brief: { ...emptyBrief("audit seo"), terms: [{ term: "crawl", weight: 0.5, occurrences: 2 }] }, unreadable: [], serp: {}, costUsd: { serp: 0.01, ai: 0.02 } }),
    );
    const controller = new AbortController();
    const brief = await createRemoteWritingApi("s").buildBrief("d1", undefined, controller.signal);
    expect(brief.terms[0].term).toBe("crawl");
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/brief`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({});
    expect(call.init.signal).toBe(controller.signal);
  });

  it("confirmation du devis : le total confirmé part dans le corps du POST du brief", async () => {
    const fetchMock = stubFetch(json({ brief: emptyBrief("audit seo") }));
    await createRemoteWritingApi("s").buildBrief("d1", { maxCostUsd: 0.03 });
    expect(lastCall(fetchMock).body).toEqual({ maxCostUsd: 0.03 });
  });

  it("409 cost_changed du brief : ApiError avec le code et le devis à jour (corps de la réponse)", async () => {
    const quote = { keyword: "k", serp: { cached: false, collectedAt: null, usd: 0.002 }, ai: { model: "m", perCallUsd: 0.02, usd: 0.04 }, totalUsd: 0.05, remainingAiUsd: 3, block: null };
    stubFetch(json({ error: "Le coût estimé a changé (0,05 $ au lieu de 0,03 $).", code: "cost_changed", quote }, 409));
    const error = (await createRemoteWritingApi("s").buildBrief("d1", { maxCostUsd: 0.03 }).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
    expect(error.errorCode).toBe("cost_changed");
    expect(error.body?.quote).toEqual(quote);
  });

  it("devis du brief : GET documents/{id}/brief/devis, forme vérifiée", async () => {
    const quote = { keyword: "k", serp: { cached: true, collectedAt: "2026-12-01T00:00:00.000Z", usd: 0 }, ai: { model: "m", perCallUsd: 0.01, usd: 0.02 }, totalUsd: 0.02, remainingAiUsd: null, block: null };
    const fetchMock = stubFetch(json({ quote }), json({ quote: { totalUsd: "x" } }));
    const remote = createRemoteWritingApi("s");
    expect(await remote.quoteBrief("d 1")).toEqual(quote);
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d%201/brief/devis`);
    expect(lastCall(fetchMock).init.method).toBeUndefined();
    await expect(remote.quoteBrief("d1")).rejects.toMatchObject({ status: 502 });
  });

  it("devis de l'article : GET documents/{id}/generer, forme vérifiée", async () => {
    const fetchMock = stubFetch(json({ quote: { model: "m", maxCostUsd: 0.02, firstAttemptMaxCostUsd: 0.01, remainingUsd: 3, blocked: null } }), json({ quote: null }));
    const remote = createRemoteWritingApi("s");
    expect(await remote.quoteArticle("d1")).toEqual({ maxCostUsd: 0.02, firstAttemptMaxCostUsd: 0.01, remainingUsd: 3, blocked: null });
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/generer`);
    expect(lastCall(fetchMock).init.method).toBeUndefined();
    await expect(remote.quoteArticle("d1")).rejects.toMatchObject({ status: 502 });
  });

  it("propose des titres : POST /titres du site, ne garde que titres et descriptions", async () => {
    const titles = [{ text: "Titre", length: 5, status: "ok" }];
    const fetchMock = stubFetch(json({ titles, descriptions: [], costUsd: 0.01, model: "m" }));
    const proposals = await createRemoteWritingApi("s").proposeTitles("d1", { keyword: "k", title: "T" });
    expect(proposals).toEqual({ titles, descriptions: [] });
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/titres`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ keyword: "k", title: "T" });
  });

  it("optimise une page : POST /optimiser, rend le document et les suggestions", async () => {
    const fetchMock = stubFetch(json({ document: DOC, scores: null, suggestions: [{ id: "s1" }], costUsd: 0.02 }, 201));
    const result = await createRemoteWritingApi("s").optimizePage({ url: "https://exemple.example/page" });
    expect(result.document).toEqual(DOC);
    expect(result.suggestions).toHaveLength(1);
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/optimiser`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ url: "https://exemple.example/page" });
  });

  it("refuse une optimisation sans suggestions", async () => {
    stubFetch(json({ document: DOC }));
    await expect(createRemoteWritingApi("s").optimizePage({ url: "https://exemple.example/" })).rejects.toMatchObject({ status: 502 });
  });
});

describe("erreurs HTTP", () => {
  it.each([
    [402, "Plafond de dépense IA atteint."],
    [503, "IA non configurée."],
    [404, "Document introuvable."],
    [409, "Générez d'abord le brief."],
    [400, "Le mot-clé est obligatoire."],
  ])("conserve le statut %i et le message du serveur", async (status, message) => {
    stubFetch(json({ error: message }, status));
    const error = await createRemoteWritingApi("s").getDocument("d1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, message });
  });

  it("donne un message par défaut quand le corps n'est pas JSON", async () => {
    stubFetch(new Response("boom", { status: 500 }));
    await expect(createRemoteWritingApi("s").listVersions("d1")).rejects.toMatchObject({ status: 500, message: "Erreur 500" });
  });
});

describe("erreurs réseau", () => {
  it("un fetch qui rejette devient une ApiError française (appel JSON)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const error = await createRemoteWritingApi("s").listDocuments().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, message: NETWORK_ERROR_MESSAGE });
    expect(NETWORK_ERROR_MESSAGE).toContain("Impossible de joindre le serveur");
  });

  it("idem pour la suppression, l'export et les flux", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const remote = createRemoteWritingApi("s");
    await expect(remote.deleteDocument("d1")).rejects.toMatchObject({ message: NETWORK_ERROR_MESSAGE });
    await expect(remote.exportDocument("d1", "docx")).rejects.toMatchObject({ message: NETWORK_ERROR_MESSAGE });
    await expect(collect(remote.generateArticle("d1"))).rejects.toMatchObject({ message: NETWORK_ERROR_MESSAGE });
    await expect(collect(remote.runSelectionCommand("d1", { command: "rephrase", selection: "x" }))).rejects.toMatchObject({ message: NETWORK_ERROR_MESSAGE });
  });

  it("une annulation volontaire n'est pas une erreur réseau", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("annulé", "AbortError")));
    const error = await createRemoteWritingApi("s").buildBrief("d1").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as Error).name).toBe("AbortError");
  });

  it("un corps de réponse qui n'est pas du JSON est une réponse inattendue (502)", async () => {
    stubFetch(new Response("<html>", { status: 200 }));
    await expect(createRemoteWritingApi("s").listDocuments()).rejects.toMatchObject({ status: 502, message: "Réponse inattendue du serveur." });
  });
});

describe("session expirée (401)", () => {
  function stubBrowser(pathname = "/seo/s/redaction", search = "?x=1") {
    vi.stubGlobal("window", { location: { pathname, search } });
  }

  it("flux, export et suppression renvoient à la connexion, puis lèvent l'erreur", async () => {
    stubBrowser();
    const remote = createRemoteWritingApi("s");
    stubFetch(json({ error: "Non authentifié." }, 401));
    await expect(collect(remote.generateArticle("d1"))).rejects.toMatchObject({ status: 401 });
    stubFetch(json({ error: "Non authentifié." }, 401));
    await expect(remote.exportDocument("d1", "html")).rejects.toMatchObject({ status: 401 });
    stubFetch(json({ error: "Non authentifié." }, 401));
    await expect(remote.deleteDocument("d1")).rejects.toMatchObject({ status: 401 });
    expect(navigation.hardNavigate).toHaveBeenCalledTimes(3);
    expect(navigation.hardNavigate).toHaveBeenCalledWith("/login?next=%2Fseo%2Fs%2Fredaction%3Fx%3D1");
  });

  it("ne redirige pas depuis la page de connexion", async () => {
    stubBrowser("/login", "");
    stubFetch(json({ error: "Non authentifié." }, 401));
    await expect(collect(createRemoteWritingApi("s").generateArticle("d1"))).rejects.toMatchObject({ status: 401 });
    expect(navigation.hardNavigate).not.toHaveBeenCalled();
  });
});

describe("flux", () => {
  it("génère l'article : POST documents/{id}/generer, corps vide, signal, deltas rendus", async () => {
    const fetchMock = stubFetch(
      sseResponse([{ type: "start" }, { type: "delta", text: "<p>Bon" }, { type: "delta", text: "jour</p>" }, { type: "done", document: DOC, version: null, truncated: false, aborted: false }]),
    );
    const controller = new AbortController();
    const parts = await collect(createRemoteWritingApi("s").generateArticle("d 1", controller.signal));
    expect(parts).toEqual(["<p>Bon", "jour</p>"]);
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d%201/generer`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({});
    expect(call.init.signal).toBe(controller.signal);
    expect((call.init.headers as Record<string, string>).Accept).toContain("text/event-stream");
  });

  it("confirmation du devis : le coût confirmé du premier appel part dans le corps du POST de la génération", async () => {
    const fetchMock = stubFetch(sseResponse([{ type: "start" }, { type: "delta", text: "<p>a</p>" }, { type: "done", document: DOC, version: null, truncated: false, aborted: false }]));
    await collect(createRemoteWritingApi("s").generateArticle("d1", undefined, { maxCostUsd: 0.0093 }));
    expect(lastCall(fetchMock).body).toEqual({ maxCostUsd: 0.0093 });
  });

  it("409 cost_changed de la génération : levé avant le premier fragment, avec le code et le devis à jour", async () => {
    const quote = { model: "m", maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null };
    stubFetch(json({ error: "Le coût estimé a changé : 0,0300 $ au plus.", code: "cost_changed", quote }, 409));
    const seen: string[] = [];
    const error = (await (async () => {
      for await (const part of createRemoteWritingApi("s").generateArticle("d1", undefined, { maxCostUsd: 0.01 })) seen.push(part);
    })().catch((e: unknown) => e)) as ApiError;
    expect(seen).toEqual([]);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
    expect(error.errorCode).toBe("cost_changed");
    expect(error.message).toBe("Le coût estimé a changé : 0,0300 $ au plus.");
    expect(error.body?.quote).toEqual(quote);
  });

  it("envoie la commande sur la sélection : POST documents/{id}/commande avec la requête", async () => {
    const fetchMock = stubFetch(sseResponse([{ type: "start" }, { type: "delta", text: "<p>Texte" }, { type: "done", html: "<p>Texte reformulé</p>", command: "rephrase" }]));
    const request = { command: "rephrase", selection: "Un passage" } as const;
    const parts = await collect(createRemoteWritingApi("s").runSelectionCommand("d1", request));
    expect(parts.join("")).toBe("<p>Texte reformulé</p>");
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/commande`);
    expect(call.body).toEqual(request);
  });

  it("transmet le HTML final de la commande à options.onDone", async () => {
    stubFetch(sseResponse([{ type: "delta", text: "<p>Texte" }, { type: "done", html: "<p>Texte propre</p>", command: "rephrase" }]));
    const finals: (string | null)[] = [];
    await collect(createRemoteWritingApi("s").runSelectionCommand("d1", { command: "rephrase", selection: "x" }, undefined, { onDone: (html) => finals.push(html) }));
    expect(finals).toEqual(["<p>Texte propre</p>"]);
  });

  it.each([402, 503])("un %i en JSON avant le flux est levé avant le premier fragment", async (status) => {
    stubFetch(json({ error: "Service refusé." }, status));
    const seen: string[] = [];
    const run = async () => {
      for await (const part of createRemoteWritingApi("s").generateArticle("d1")) seen.push(part);
    };
    await expect(run()).rejects.toMatchObject({ status, message: "Service refusé." });
    expect(seen).toEqual([]);
  });

  it.each([
    [402, "Plafond atteint."],
    [503, "IA non configurée."],
    [500, "Erreur interne du serveur."],
  ])("un événement error %i dans le flux est levé en ApiError", async (status, message) => {
    stubFetch(sseResponse([{ type: "start" }, { type: "delta", text: "début" }, { type: "error", error: message, status }]));
    const seen: string[] = [];
    const run = async () => {
      for await (const part of createRemoteWritingApi("s").runSelectionCommand("d1", { command: "expand", selection: "x" })) seen.push(part);
    };
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, message });
    expect(seen).toEqual(["début"]);
  });

  it("un événement error sans fragment préalable est levé aussi (402 dès l'ouverture)", async () => {
    stubFetch(sseResponse([{ type: "start" }, { type: "error", error: "Plafond atteint.", status: 402 }]));
    await expect(collect(createRemoteWritingApi("s").generateArticle("d1"))).rejects.toMatchObject({ status: 402, message: "Plafond atteint." });
  });

  it("une coupure au milieu du flux (ni done ni error) est une erreur 502 après les fragments reçus", async () => {
    stubFetch(sseResponse([{ type: "start" }, { type: "delta", text: "<p>Début" }]));
    const seen: string[] = [];
    const run = async () => {
      for await (const part of createRemoteWritingApi("s").generateArticle("d1")) seen.push(part);
    };
    await expect(run()).rejects.toMatchObject({ status: 502 });
    expect(seen).toEqual(["<p>Début"]);
  });

  it("une annulation avant la réponse se termine sans erreur", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("annulé", "AbortError")));
        });
      }),
    );
    const done = collect(createRemoteWritingApi("s").generateArticle("d1", controller.signal));
    setTimeout(() => controller.abort(), 5);
    expect(await done).toEqual([]);
  });

  it("une annulation pendant le flux se termine sans erreur", async () => {
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: "delta", text: "début" })}\n\n`));
      },
    });
    stubFetch(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
    const seen: string[] = [];
    for await (const part of createRemoteWritingApi("s").generateArticle("d1", controller.signal)) {
      seen.push(part);
      controller.abort();
    }
    expect(seen).toEqual(["début"]);
  });
});

describe("export", () => {
  it("télécharge le fichier avec le nom de l'en-tête (export?format=)", async () => {
    const fetchMock = stubFetch(
      new Response("<html></html>", { headers: { "content-type": "text/html", "content-disposition": 'attachment; filename="audit-seo.html"' } }),
    );
    const file = await createRemoteWritingApi("s").exportDocument("d1", "html");
    expect(file.fileName).toBe("audit-seo.html");
    expect(await file.blob.text()).toBe("<html></html>");
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/export?format=html`);
  });

  it("demande le format docx, choisit un nom par défaut et signale une erreur 400", async () => {
    const fetchMock = stubFetch(new Response("x"), json({ error: "Choisissez un format d'export : docx ou html." }, 400));
    const remote = createRemoteWritingApi("s");
    expect((await remote.exportDocument("d1", "docx")).fileName).toBe("document.docx");
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/export?format=docx`);
    await expect(remote.exportDocument("d1", "docx")).rejects.toMatchObject({ status: 400, message: "Choisissez un format d'export : docx ou html." });
  });
});

describe("liens internes", () => {
  const OK = {
    status: "ok",
    auditFinishedAt: "2026-11-12T09:30:00.000Z",
    pageCount: 3,
    truncated: false,
    outgoing: [{ url: "https://e.fr/a", title: "A", score: 60, anchor: "audit", passage: "Un audit.", blockIndex: 0, blockOffset: 3, passageOffset: 0, anchorOffset: 3, fromTrackedKeyword: true }],
    incoming: [{ url: "https://e.fr/b", title: "B", score: 50, inlinks: 2, anchor: "audit seo", anchorAlternatives: ["audit seo"], reasonCode: "keyword", reason: "Cette page parle du même sujet." }],
    knownUrls: ["https://e.fr/a", "https://e.fr/b"],
    alreadyLinkedUrls: [],
  };

  it("envoie le texte courant en POST sur liens-internes et rend la réponse", async () => {
    const fetchMock = stubFetch(json(OK));
    const result = await createRemoteWritingApi("s").getInternalLinks("d1", { html: "<p>Un audit.</p>", title: "Titre" });
    expect(result).toEqual(OK);
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/liens-internes`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ html: "<p>Un audit.</p>", title: "Titre" });
  });

  it("rend une réponse « sans audit »", async () => {
    stubFetch(json({ ...OK, status: "no_audit", auditFinishedAt: null, pageCount: 0, outgoing: [], incoming: [], knownUrls: [] }));
    const result = await createRemoteWritingApi("s").getInternalLinks("d1", {});
    expect(result.status).toBe("no_audit");
    expect(result.knownUrls).toEqual([]);
  });

  it("refuse une forme inattendue (502) et garde le message du serveur pour une erreur HTTP", async () => {
    stubFetch(json({ status: "ok" }), json({ error: "Document introuvable." }, 404));
    const remote = createRemoteWritingApi("s");
    await expect(remote.getInternalLinks("d1", {})).rejects.toMatchObject({ status: 502, message: "Réponse inattendue du serveur." });
    await expect(remote.getInternalLinks("d1", {})).rejects.toMatchObject({ status: 404, message: "Document introuvable." });
  });

  it("parseInternalLinks refuse une liste mal formée", () => {
    expect(() => parseInternalLinks({ ...OK, outgoing: [{ url: 3 }] })).toThrow(ApiError);
    expect(() => parseInternalLinks({ ...OK, knownUrls: [1] })).toThrow(ApiError);
    expect(() => parseInternalLinks("x")).toThrow(ApiError);
  });
});

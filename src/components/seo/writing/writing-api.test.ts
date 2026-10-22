import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { emptyBrief, type SiteWritingProfile } from "@/lib/seo/writing/types";
import { createRemoteWritingApi, fileNameFromDisposition, parseBrief, parseProfile, unwrap } from "./writing-api";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const DOC = { id: "d1", keyword: "audit seo", title: "Titre" };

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

afterEach(() => vi.unstubAllGlobals());

describe("fonctions pures", () => {
  it("déballe une réponse enveloppée ou nue", () => {
    expect(unwrap({ document: { id: 1 } }, "document")).toEqual({ id: 1 });
    expect(unwrap({ id: 1 }, "document")).toEqual({ id: 1 });
    expect(unwrap([1], "documents")).toEqual([1]);
  });

  it("lit la fiche et rend une fiche vide si elle est absente", () => {
    expect(parseProfile({ profile: null }).tone).toBe(3);
    expect(parseProfile({ activity: "Agence", audience: "", tone: 4, avoidWords: [], instructions: "" }).activity).toBe("Agence");
    expect(() => parseProfile({ profile: { tone: 9 } })).toThrow(ApiError);
    expect(() => parseProfile("x")).toThrow("Réponse inattendue du serveur.");
  });

  it("complète un brief partiel et refuse une valeur qui n'est pas un objet", () => {
    expect(parseBrief({ brief: { keyword: "a" } }).wordCount.target).toBe(900);
    expect(() => parseBrief({ brief: 3 })).toThrow(ApiError);
  });

  it("lit le nom de fichier de l'en-tête", () => {
    expect(fileNameFromDisposition('attachment; filename="article.docx"')).toBe("article.docx");
    expect(fileNameFromDisposition("attachment; filename=article.html")).toBe("article.html");
    expect(fileNameFromDisposition("attachment; filename=\"a.docx\"; filename*=UTF-8''%C3%A9t%C3%A9.docx")).toBe("été.docx");
    expect(fileNameFromDisposition(null)).toBeNull();
    expect(fileNameFromDisposition("inline")).toBeNull();
  });
});

describe("documents et fiche", () => {
  it("lit et enregistre la fiche (PUT)", async () => {
    const profile: SiteWritingProfile = { activity: "A", audience: "B", tone: 4, avoidWords: ["x"], instructions: "" };
    const fetchMock = stubFetch(json({ profile }), json({ profile }));
    const remote = createRemoteWritingApi("site 1");
    expect(await remote.getProfile()).toEqual(profile);
    expect(await remote.saveProfile(profile)).toEqual(profile);
    expect(lastCall(fetchMock, 0).url).toBe("/api/seo/site%201/redaction/profil");
    expect(lastCall(fetchMock, 1).init.method).toBe("PUT");
    expect(lastCall(fetchMock, 1).body).toEqual(profile);
  });

  it("liste (enveloppée ou nue), crée, lit, modifie, supprime", async () => {
    const fetchMock = stubFetch(
      json({ documents: [DOC] }),
      json([DOC]),
      json({ document: DOC }, 201),
      json(DOC),
      json({ document: DOC }),
      new Response(null, { status: 204 }),
    );
    const remote = createRemoteWritingApi("s");
    expect(await remote.listDocuments()).toEqual([DOC]);
    expect(await remote.listDocuments()).toEqual([DOC]);
    expect(await remote.createDocument({ keyword: "audit seo" })).toEqual(DOC);
    expect(await remote.getDocument("d/1")).toEqual(DOC);
    expect(await remote.updateDocument("d1", { title: "Nouveau" })).toEqual(DOC);
    await expect(remote.deleteDocument("d1")).resolves.toBeUndefined();

    expect(lastCall(fetchMock, 0).url).toBe("/api/seo/s/redaction/documents");
    expect(lastCall(fetchMock, 2).init.method).toBe("POST");
    expect(lastCall(fetchMock, 2).body).toEqual({ keyword: "audit seo" });
    expect(lastCall(fetchMock, 3).url).toBe("/api/seo/s/redaction/documents/d%2F1");
    expect(lastCall(fetchMock, 4).init.method).toBe("PATCH");
    expect(lastCall(fetchMock, 4).body).toEqual({ title: "Nouveau" });
    expect(lastCall(fetchMock, 5).init.method).toBe("DELETE");
  });

  it("refuse une réponse de liste inattendue", async () => {
    stubFetch(json({ documents: "non" }));
    await expect(createRemoteWritingApi("s").listDocuments()).rejects.toMatchObject({ status: 502 });
  });
});

describe("versions", () => {
  it("liste, enregistre, lit et restaure", async () => {
    const version = { id: "v1", documentId: "d1" };
    const fetchMock = stubFetch(json({ versions: [version] }), json({ version }, 201), json(version), json({ document: DOC }));
    const remote = createRemoteWritingApi("s");
    expect(await remote.listVersions("d1")).toEqual([version]);
    expect(await remote.saveVersion("d1", { kind: "MANUAL_SAVE", content: "<p>a</p>" })).toEqual(version);
    expect(await remote.getVersion("d1", "v1")).toEqual(version);
    expect(await remote.restoreVersion("d1", "v1")).toEqual(DOC);
    expect(lastCall(fetchMock, 0).url).toBe("/api/seo/s/redaction/documents/d1/versions");
    expect(lastCall(fetchMock, 1).init.method).toBe("POST");
    expect(lastCall(fetchMock, 1).body).toEqual({ kind: "MANUAL_SAVE", content: "<p>a</p>" });
    expect(lastCall(fetchMock, 2).url).toBe("/api/seo/s/redaction/documents/d1/versions/v1");
    expect(lastCall(fetchMock, 3).url).toBe("/api/seo/s/redaction/documents/d1/versions/v1/restaurer");
    expect(lastCall(fetchMock, 3).init.method).toBe("POST");
  });
});

describe("brief, titres, optimisation", () => {
  it("construit le brief (POST, signal transmis, validation)", async () => {
    const fetchMock = stubFetch(json({ brief: { ...emptyBrief("audit seo"), terms: [{ term: "crawl", weight: 0.5, occurrences: 2 }] } }));
    const controller = new AbortController();
    const brief = await createRemoteWritingApi("s").buildBrief("d1", { keyword: "audit seo" }, controller.signal);
    expect(brief.terms[0].term).toBe("crawl");
    const call = lastCall(fetchMock);
    expect(call.url).toBe("/api/seo/s/redaction/documents/d1/brief");
    expect(call.body).toEqual({ keyword: "audit seo" });
    expect(call.init.signal).toBe(controller.signal);
  });

  it("propose des titres et optimise une page", async () => {
    const proposals = { titles: [], descriptions: [] };
    const fetchMock = stubFetch(json({ proposals }), json({ document: DOC, suggestions: [{ id: "s1" }] }));
    const remote = createRemoteWritingApi("s");
    expect(await remote.proposeTitles("d1", { keyword: "k" })).toEqual(proposals);
    const result = await remote.optimizePage({ url: "https://exemple.example/page" });
    expect(result.document).toEqual(DOC);
    expect(result.suggestions).toHaveLength(1);
    expect(lastCall(fetchMock, 0).url).toBe("/api/seo/s/redaction/documents/d1/titres");
    expect(lastCall(fetchMock, 1).url).toBe("/api/seo/s/redaction/optimisation");
    expect(lastCall(fetchMock, 1).body).toEqual({ url: "https://exemple.example/page" });
  });

  it("refuse une optimisation sans suggestions", async () => {
    stubFetch(json({ document: DOC }));
    await expect(createRemoteWritingApi("s").optimizePage({ url: "https://exemple.example/" })).rejects.toMatchObject({ status: 502 });
  });
});

describe("erreurs", () => {
  it.each([
    [402, "Plafond de dépense IA atteint."],
    [503, "IA non configurée."],
    [404, "Document introuvable."],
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

describe("flux", () => {
  it("génère l'article en SSE : URL, méthode, signal", async () => {
    const fetchMock = stubFetch(
      new Response('data: {"text":"<p>Bon"}\n\ndata: {"text":"jour</p>"}\n\ndata: [DONE]\n\n', {
        headers: { "content-type": "text/event-stream" },
      }),
    );
    const controller = new AbortController();
    const parts = await collect(createRemoteWritingApi("s").generateArticle("d1", controller.signal));
    expect(parts).toEqual(["<p>Bon", "jour</p>"]);
    const call = lastCall(fetchMock);
    expect(call.url).toBe("/api/seo/s/redaction/documents/d1/generation");
    expect(call.init.method).toBe("POST");
    expect(call.init.signal).toBe(controller.signal);
  });

  it("envoie la commande sur la sélection et lit un flux brut", async () => {
    const fetchMock = stubFetch(new Response("Texte reformulé", { headers: { "content-type": "text/plain; charset=utf-8" } }));
    const request = { command: "rephrase", selection: "Un passage" } as const;
    const parts = await collect(createRemoteWritingApi("s").runSelectionCommand("d1", request));
    expect(parts.join("")).toBe("Texte reformulé");
    const call = lastCall(fetchMock);
    expect(call.url).toBe("/api/seo/s/redaction/documents/d1/commande");
    expect(call.body).toEqual(request);
  });

  it.each([402, 503])("lève l'erreur %i avant le premier fragment", async (status) => {
    stubFetch(json({ error: "Service refusé." }, status));
    const seen: string[] = [];
    const run = async () => {
      for await (const part of createRemoteWritingApi("s").generateArticle("d1")) seen.push(part);
    };
    await expect(run()).rejects.toMatchObject({ status, message: "Service refusé." });
    expect(seen).toEqual([]);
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
        c.enqueue(new TextEncoder().encode("début"));
      },
    });
    stubFetch(new Response(stream, { headers: { "content-type": "text/plain" } }));
    const seen: string[] = [];
    for await (const part of createRemoteWritingApi("s").generateArticle("d1", controller.signal)) {
      seen.push(part);
      controller.abort();
    }
    expect(seen).toEqual(["début"]);
  });
});

describe("export", () => {
  it("télécharge le fichier avec le nom de l'en-tête", async () => {
    const fetchMock = stubFetch(
      new Response("<html></html>", { headers: { "content-type": "text/html", "content-disposition": 'attachment; filename="audit-seo.html"' } }),
    );
    const file = await createRemoteWritingApi("s").exportDocument("d1", "html");
    expect(file.fileName).toBe("audit-seo.html");
    expect(await file.blob.text()).toBe("<html></html>");
    expect(lastCall(fetchMock).url).toBe("/api/seo/s/redaction/documents/d1/export?format=html");
  });

  it("choisit un nom par défaut et signale une erreur 501", async () => {
    stubFetch(new Response("x"), json({ error: "Export Word indisponible." }, 501));
    const remote = createRemoteWritingApi("s");
    expect((await remote.exportDocument("d1", "docx")).fileName).toBe("document.docx");
    await expect(remote.exportDocument("d1", "docx")).rejects.toMatchObject({ status: 501, message: "Export Word indisponible." });
  });
});

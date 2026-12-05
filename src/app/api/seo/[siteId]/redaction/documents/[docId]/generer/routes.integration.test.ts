import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCallOptions, AiState, AiTextStream } from "@/lib/seo/ai/types";
import { emptyBrief, type ContentBrief, type WritingDocumentDto } from "@/lib/seo/writing/types";

/** Route de génération d'article contre une VRAIE base SQLite temporaire ; le client IA est simulé (aucun appel réseau). */

const ai = vi.hoisted(() => ({
  state: { configured: true, model: "modele/test", message: null } as AiState,
  aiStream: vi.fn<(options: AiCallOptions) => AiTextStream>(),
}));

vi.mock("@/lib/seo/ai/client", () => ({
  getAiState: () => ai.state,
  aiStream: (options: AiCallOptions) => ai.aiStream(options),
  aiComplete: vi.fn(),
}));

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("../../route");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-writegen-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("../../route");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  ai.state = { configured: true, model: "modele/test", message: null };
  ai.aiStream.mockReset();
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

type GenCtx = Parameters<typeof route.POST>[1];
type ListCtx = Parameters<typeof listRoute.POST>[1];
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const path = (siteId: string, docId: string) => `/${siteId}/redaction/documents/${docId}/generer`;
const post = (siteId: string, docId: string, body?: unknown, signal?: AbortSignal) =>
  route.POST(
    new NextRequest(`http://localhost/api/seo${path(siteId, docId)}`, {
      method: "POST",
      ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    }),
    ctx<GenCtx>({ siteId, docId }),
  );
const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

const usableBrief = (): ContentBrief => ({ ...emptyBrief("logiciel immo"), outline: [{ level: 2, title: "Pourquoi un logiciel" }] });

async function createDoc(siteId: string, brief: ContentBrief | null = usableBrief()) {
  const res = await listRoute.POST(
    new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keyword: "logiciel immo", title: "Guide complet" }),
    }),
    ctx<ListCtx>({ siteId }),
  );
  expect(res.status).toBe(201);
  const doc = ((await res.json()) as { document: WritingDocumentDto }).document;
  if (brief) await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { brief: JSON.stringify(brief) } });
  return doc;
}

const result = (text: string, truncated = false) => ({
  text,
  usage: { inputTokens: 1200, outputTokens: 800, cachedTokens: 0, costUsd: 0.0123, costSource: "reported" as const },
  model: "modele/test",
  truncated,
});

function streamOf(chunks: string[], opts: { fail?: unknown; truncated?: boolean } = {}): AiTextStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
      if (opts.fail) throw opts.fail;
    },
    async result() {
      return result(chunks.join(""), opts.truncated);
    },
  };
}

type Ev = { type: string } & Record<string, unknown>;
async function readSse(res: Response): Promise<Ev[]> {
  const raw = await res.text();
  return raw
    .split("\n\n")
    .map((b) => b.trim())
    .filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6)) as Ev);
}

const statusOf = (docId: string) => db.prisma.seoWritingDocument.findUnique({ where: { id: docId }, select: { status: true } }).then((d) => d?.status);
const versionsOf = (docId: string) => db.prisma.seoWritingVersion.findMany({ where: { documentId: docId }, orderBy: { createdAt: "asc" } });

describe("POST /redaction/documents/[docId]/generer", () => {
  it("flux complet : start, delta, done ; version AI_GENERATION, document à jour, statut DRAFT, HTML nettoyé", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf(["<h2>Pourquoi</h2>", "<p>Texte utile</p>", "<script>alert(1)</script>"]));

    const res = await post(site.id, doc.id, { instruction: "  Plus court  " });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = await readSse(res);

    expect(events[0]).toEqual({ type: "start" });
    expect(events.filter((e) => e.type === "delta").map((e) => e.text)).toEqual(["<h2>Pourquoi</h2>", "<p>Texte utile</p>", "<script>alert(1)</script>"]);
    const done = events.at(-1) as Ev;
    expect(done).toMatchObject({ type: "done", truncated: false, aborted: false, usage: { costUsd: 0.0123, inputTokens: 1200, outputTokens: 800, model: "modele/test" } });
    const d = done.document as WritingDocumentDto;
    expect(d.status).toBe("DRAFT");
    expect(d.content).toContain("<p>Texte utile</p>");
    expect(d.content).not.toContain("script");
    expect(done.version).toMatchObject({ kind: "AI_GENERATION", label: "Génération IA" });

    const generated = (await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION");
    expect(generated).toHaveLength(1);
    expect(generated[0].content).not.toContain("alert");
    expect(generated[0].title).toBe("Guide complet");
    const stored = await db.prisma.seoWritingDocument.findUnique({ where: { id: doc.id } });
    expect(stored?.content).toBe(generated[0].content);
    expect(stored?.status).toBe("DRAFT");

    // Le client IA simulé reçoit l'usage, l'effort et les rattachements.
    expect(ai.aiStream).toHaveBeenCalledTimes(1);
    const options = ai.aiStream.mock.calls[0][0];
    expect(options).toMatchObject({ usage: "article", effort: "high", siteId: site.id, documentId: doc.id });
    expect(options.user).toContain("Plus court");
  });

  it("les sources du document sont transmises à l'IA ; le JSON-LD est recalculé avec le texte généré", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    await db.prisma.seoWritingDocument.update({
      where: { id: doc.id },
      data: { sources: JSON.stringify([{ titre: "Rapport annuel", url: "https://exemple.org/rapport" }]), authorName: "Awa Koné" },
    });
    ai.aiStream.mockReturnValue(streamOf(["<h2>Pourquoi</h2><p>Texte utile</p>"]));
    const events = await readSse(await post(site.id, doc.id));
    const done = events.at(-1) as Ev;
    expect(done.type).toBe("done");
    const options = ai.aiStream.mock.calls[0][0];
    expect(options.user).toContain("UNIQUEMENT ces sources");
    expect(options.user).toContain("Rapport annuel — https://exemple.org/rapport");
    const stored = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } });
    const ld = JSON.parse(stored.structuredData ?? "[]") as { author?: { name: string }; citation?: { url: string }[] }[];
    expect(ld[0].author?.name).toBe("Awa Koné");
    expect(ld[0].citation?.[0].url).toBe("https://exemple.org/rapport");
  });

  it("sans source : consigne de ne rien citer ni inventer", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf(["<p>Texte</p>"]));
    await readSse(await post(site.id, doc.id));
    expect(ai.aiStream.mock.calls[0][0].user).toContain("aucune source n'est fournie");
  });

  it("réponse tronquée : version enregistrée et truncated vrai", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf(["<p>Long texte</p>"], { truncated: true }));
    const events = await readSse(await post(site.id, doc.id));
    expect(events.at(-1)).toMatchObject({ type: "done", truncated: true, aborted: false });
    expect((await versionsOf(doc.id)).some((v) => v.kind === "AI_GENERATION")).toBe(true);
  });

  it("annulation en cours de flux : texte partiel conservé (Génération interrompue), statut DRAFT", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const controller = new AbortController();
    ai.aiStream.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield "<p>Début de l'article</p>";
        controller.abort();
        throw new AiError("aborted", "Appel annulé.");
      },
      async result() {
        return result("");
      },
    });
    const events = await readSse(await post(site.id, doc.id, undefined, controller.signal));
    const done = events.at(-1) as Ev;
    expect(done).toMatchObject({ type: "done", aborted: true });
    expect(done.version).toMatchObject({ kind: "AI_GENERATION", label: "Génération interrompue" });
    const generated = (await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION");
    expect(generated).toHaveLength(1);
    expect(generated[0].label).toBe("Génération interrompue");
    expect(generated[0].content).toContain("Début de l'article");
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("annulation avant tout texte : aucune version", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const controller = new AbortController();
    ai.aiStream.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        controller.abort();
        throw new AiError("aborted", "Appel annulé.");
      },
      async result() {
        return result("");
      },
    });
    const events = await readSse(await post(site.id, doc.id, undefined, controller.signal));
    expect(events.at(-1)).toMatchObject({ type: "done", aborted: true, version: null });
    expect((await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION")).toHaveLength(0);
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("erreur en cours de flux : événement error (statut, message français), partiel conservé, statut DRAFT", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf(["<p>Premier paragraphe</p>"], { fail: new AiError("server", "Le service d'IA a rencontré une erreur.", { status: 500 }) }));
    const events = await readSse(await post(site.id, doc.id));
    expect(events.at(-1)).toEqual({ type: "error", error: "Le service d'IA a rencontré une erreur.", status: 502 });
    expect(events.some((e) => e.type === "done")).toBe(false);
    const generated = (await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION");
    expect(generated).toHaveLength(1);
    expect(generated[0].label).toBe("Génération interrompue par une erreur");
    expect(generated[0].content).toContain("Premier paragraphe");
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("plafond atteint dans le flux : événement error 402, aucune version, statut DRAFT", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf([], { fail: new AiError("cap_reached", "Le plafond mensuel de dépense IA est atteint.") }));
    const events = await readSse(await post(site.id, doc.id));
    expect(events.at(-1)).toMatchObject({ type: "error", status: 402 });
    expect((await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION")).toHaveLength(0);
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("brief vide : 409 JSON, aucun appel IA", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id, null);
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(409);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toBe("Générez d'abord le brief de ce document avant de rédiger l'article.");
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("génération déjà en cours (récente) : 409 ; périmée (11 minutes) : autorisée", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { status: "GENERATING" } });
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("Une génération est déjà en cours pour ce document.");
    expect(ai.aiStream).not.toHaveBeenCalled();

    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { status: "GENERATING", updatedAt: new Date(Date.now() - 11 * 60 * 1000) } });
    ai.aiStream.mockReturnValue(streamOf(["<p>Reprise</p>"]));
    const ok = await post(site.id, doc.id);
    expect(ok.status).toBe(200);
    expect((await readSse(ok)).at(-1)).toMatchObject({ type: "done" });
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("IA non configurée : 503 JSON sans flux", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.state = { configured: false, model: "modele/test", message: "L'IA n'est pas configurée." };
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toBe("L'IA n'est pas configurée.");
    expect(ai.aiStream).not.toHaveBeenCalled();
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("site archivé : 409", async () => {
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    const doc = await createDoc(site.id);
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(409);
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("isolation par site, site ou document inconnus : 404", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await createDoc(a.id);
    expect((await post(b.id, doc.id)).status).toBe(404);
    expect((await post(a.id, "inconnu")).status).toBe(404);
    expect((await post("inconnu", doc.id)).status).toBe(404);
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("corps invalide : 400 ; corps absent accepté", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    expect((await post(site.id, doc.id, "{pas du json")).status).toBe(400);
    expect((await post(site.id, doc.id, { instruction: "x".repeat(1001) })).status).toBe(400);
    expect((await post(site.id, doc.id, { instruction: 12 })).status).toBe(400);
    expect(ai.aiStream).not.toHaveBeenCalled();
    ai.aiStream.mockReturnValue(streamOf(["<p>Ok</p>"]));
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(200);
    await readSse(res);
  });

  it("plafond mensuel déjà atteint : 402 JSON avant l'ouverture du flux, aucun appel au client IA", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    await db.prisma.seoAiSpend.create({ data: { month: new Date().toISOString().slice(0, 7), usage: "article", model: "m", costUsd: 100 } });
    const res = await post(site.id, doc.id);
    expect(res.status).toBe(402);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toContain("plafond mensuel d'IA est atteint");
    expect(ai.aiStream).not.toHaveBeenCalled();
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });
});

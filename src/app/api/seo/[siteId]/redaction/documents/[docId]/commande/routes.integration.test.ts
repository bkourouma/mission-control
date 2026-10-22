import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCallOptions, AiStreamResult, AiTextStream } from "@/lib/seo/ai/types";
import { emptyBrief, SELECTION_COMMANDS, type SelectionCommand } from "@/lib/seo/writing/types";

/** Route POST .../documents/[docId]/commande contre une VRAIE base SQLite temporaire et un client IA simulé. */

const ai = vi.hoisted(() => ({
  getAiState: vi.fn(),
  aiStream: vi.fn(),
  aiComplete: vi.fn(),
}));
vi.mock("@/lib/seo/ai/client", () => ai);

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let documents: typeof import("@/lib/seo/writing/documents");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-commande-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  documents = await import("@/lib/seo/writing/documents");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoWritingProfile.deleteMany();
  await db.prisma.site.deleteMany();
  ai.getAiState.mockReset().mockReturnValue({ configured: true, model: "m", message: null });
  ai.aiStream.mockReset();
  ai.aiComplete.mockReset();
});

type Event = Record<string, unknown> & { type: string };

function fakeStream(chunks: string[], opts: { failWith?: unknown; text?: string } = {}): AiTextStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
      if (opts.failWith) throw opts.failWith;
    },
    async result(): Promise<AiStreamResult> {
      return {
        text: opts.text ?? chunks.join(""),
        usage: { inputTokens: 120, outputTokens: 40, cachedTokens: 0, costUsd: 0.003, costSource: "reported" },
        model: "modele-test",
        truncated: false,
      };
    },
  };
}

const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const mkDoc = (site: { id: string; domain: string }, input: Record<string, unknown> = {}) =>
  documents.createDocument(site, { keyword: "plomberie", title: "Guide", ...input } as never, { content: "<p>Le robinet fuit.</p>" });

const request = (siteId: string, docId: string, body?: unknown, signal?: AbortSignal) =>
  new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/commande`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    signal,
  });
const call = (siteId: string, docId: string, body?: unknown, signal?: AbortSignal) =>
  route.POST(request(siteId, docId, body, signal), { params: Promise.resolve({ siteId, docId }) } as unknown as Parameters<typeof route.POST>[1]);

async function events(res: Response): Promise<Event[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice(6)) as Event);
}

describe("route des commandes sur une sélection", () => {
  it.each(SELECTION_COMMANDS.map((c) => c.id as SelectionCommand))("flux complet pour la commande %s", async (command) => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockReturnValue(fakeStream(["<p>Voici </p>", "<p>le texte.</p><script>alert(1)</script>"]));
    const res = await call(site.id, doc.id, { command, selection: "Le robinet fuit.", question: "Pourquoi ?" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const evs = await events(res);
    expect(evs.map((e) => e.type)).toEqual(["start", "delta", "delta", "done"]);
    const done = evs[3];
    expect(done).toMatchObject({ command, truncated: false, aborted: false, usage: { costUsd: 0.003, inputTokens: 120, outputTokens: 40, model: "modele-test" } });
    expect(done.html).toContain("le texte.");
    expect(done.html).not.toContain("<script");
  });

  it("n'enregistre rien : aucune version, document inchangé", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const versionsBefore = await db.prisma.seoWritingVersion.count();
    ai.aiStream.mockReturnValue(fakeStream(["<p>Autre texte.</p>"]));
    await events(await call(site.id, doc.id, { command: "rephrase", selection: "Le robinet fuit." }));
    expect(await db.prisma.seoWritingVersion.count()).toBe(versionsBefore);
    const after = await documents.getDocument(site.id, doc.id);
    expect(after).toEqual(doc);
  });

  it("transmet l'effort, l'usage, le site et le document au client IA, avec le brief s'il est utilisable", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site, { brief: { ...emptyBrief("plomberie"), outline: [{ level: 2, title: "Les fuites" }] } });
    ai.aiStream.mockReturnValue(fakeStream(["<p>ok</p>"]));
    await events(await call(site.id, doc.id, { command: "expand", selection: "Le robinet fuit." }));
    const options = ai.aiStream.mock.calls[0][0] as AiCallOptions;
    expect(options).toMatchObject({ usage: "command", siteId: site.id, documentId: doc.id, effort: SELECTION_COMMANDS.find((c) => c.id === "expand")?.effort });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.system.map((b) => b.text).join("\n")).toContain("Brief du contenu");
  });

  it("sans brief utilisable, aucun bloc de brief n'est envoyé", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockReturnValue(fakeStream(["<p>ok</p>"]));
    await events(await call(site.id, doc.id, { command: "rephrase", selection: "Le robinet fuit." }));
    const options = ai.aiStream.mock.calls[0][0] as AiCallOptions;
    expect(options.system.map((b) => b.text).join("\n")).not.toContain("Brief du contenu");
  });

  it("refuse avant le flux : question manquante, sélection vide ou trop longue, commande inconnue (400 JSON)", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const bads: unknown[] = [
      { command: "ask", selection: "Texte" },
      { command: "rephrase", selection: "   " },
      { command: "rephrase", selection: "a".repeat(20_001) },
      { command: "traduire", selection: "Texte" },
      "{pas du json",
    ];
    for (const body of bads) {
      const res = await call(site.id, doc.id, body);
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(typeof ((await res.json()) as { error: string }).error).toBe("string");
    }
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("accepte une sélection de 20 000 caractères", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockReturnValue(fakeStream(["<p>ok</p>"]));
    const res = await call(site.id, doc.id, { command: "summarize", selection: "a".repeat(20_000) });
    expect((await events(res)).at(-1)?.type).toBe("done");
  });

  it("document d'un autre site : 404 JSON ; site inconnu : 404", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await mkDoc(a);
    const body = { command: "rephrase", selection: "Texte" };
    const other = await call(b.id, doc.id, body);
    expect(other.status).toBe(404);
    expect(other.headers.get("content-type")).toContain("application/json");
    expect((await call("inconnu", doc.id, body)).status).toBe(404);
    expect((await call(a.id, "inconnu", body)).status).toBe(404);
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("site archivé : 409 sans appel IA", async () => {
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id, { command: "rephrase", selection: "Texte" });
    expect(res.status).toBe(409);
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("IA non configurée : 503 JSON, pas de flux", async () => {
    ai.getAiState.mockReturnValue({ configured: false, model: "m", message: "L'IA n'est pas configurée." });
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id, { command: "rephrase", selection: "Texte" });
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toBe("L'IA n'est pas configurée.");
    expect(ai.aiStream).not.toHaveBeenCalled();
  });

  it("annulation : événement done avec aborted vrai et le texte partiel", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockReturnValue(fakeStream(["<p>Début</p>"], { failWith: new AiError("aborted", "Appel annulé.") }));
    const evs = await events(await call(site.id, doc.id, { command: "rephrase", selection: "Texte" }));
    expect(evs.map((e) => e.type)).toEqual(["start", "delta", "done"]);
    expect(evs[2]).toMatchObject({ aborted: true, html: "<p>Début</p>", usage: { costUsd: 0 } });
  });

  it("erreur du port en cours de flux : événement error en français, sans secret", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockReturnValue(fakeStream(["<p>Début</p>"], { failWith: new AiError("server", "Le service d'IA a rencontré une erreur.") }));
    const res = await call(site.id, doc.id, { command: "rephrase", selection: "Texte" });
    expect(res.status).toBe(200);
    const evs = await events(res);
    expect(evs.map((e) => e.type)).toEqual(["start", "delta", "error"]);
    expect(evs[2]).toMatchObject({ error: "Le service d'IA a rencontré une erreur.", status: 502 });
  });

  it("plafond atteint pendant le flux : événement error avec status 402", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    ai.aiStream.mockImplementation(() => {
      throw new AiError("cap_reached", "Le plafond mensuel de dépense IA est atteint.");
    });
    const res = await call(site.id, doc.id, { command: "rephrase", selection: "Texte" });
    expect(res.status).toBe(200);
    const evs = await events(res);
    expect(evs.at(-1)).toMatchObject({ type: "error", status: 402, error: "Le plafond mensuel de dépense IA est atteint." });
  });

  it("plafond mensuel déjà atteint : 402 JSON avant l'ouverture du flux, aucun appel au client IA", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    await db.prisma.seoAiSpend.create({ data: { month: new Date().toISOString().slice(0, 7), usage: "article", model: "m", costUsd: 100 } });
    const res = await call(site.id, doc.id, { command: "rephrase", selection: "Texte" });
    expect(res.status).toBe(402);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { error: string }).error).toContain("plafond mensuel d'IA est atteint");
    expect(ai.aiStream).not.toHaveBeenCalled();
  });
});

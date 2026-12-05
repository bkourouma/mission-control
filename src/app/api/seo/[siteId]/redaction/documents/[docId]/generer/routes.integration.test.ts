import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCallOptions, AiState, AiTextStream } from "@/lib/seo/ai/types";
import { emptyBrief, type ContentBrief, type WritingDocumentDto } from "@/lib/seo/writing/types";
import { ARTICLE_INCOMPLETE_STATUS } from "@/components/seo/writing/generation-logic";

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
// Importé après DATABASE_URL (il charge `@/lib/db` par ses dépendances).
let article: typeof import("@/lib/seo/writing/article");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-writegen-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("../../route");
  route = await import("./route");
  article = await import("@/lib/seo/writing/article");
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

const result = (text: string, truncated = false, costUsd = 0.0123) => ({
  text,
  usage: { inputTokens: 1200, outputTokens: 800, cachedTokens: 0, costUsd, costSource: "reported" as const },
  model: "modele/test",
  truncated,
  finishReason: truncated ? "length" : "stop",
});

function streamOf(chunks: string[], opts: { fail?: unknown; truncated?: boolean; costUsd?: number } = {}): AiTextStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
      if (opts.fail) throw opts.fail;
    },
    async result() {
      return result(chunks.join(""), opts.truncated, opts.costUsd);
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
    expect(options).toMatchObject({ usage: "article", siteId: site.id, documentId: doc.id, reasoning: "off" });
    expect(options.effort).not.toBe("high");
    // Le texte visible garde tout son budget : la limite totale ajoute la marge de raisonnement.
    expect(options.maxOutputTokens).toBe(article.articleTokenBudget(usableBrief()).total);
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

  it("réponse tronquée avec texte : version « incomplète » enregistrée, événement error 413 (jamais un succès muet)", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValue(streamOf(["<p>Long texte</p>"], { truncated: true }));
    const events = await readSse(await post(site.id, doc.id));
    expect(events.some((e) => e.type === "done")).toBe(false);
    const last = events.at(-1) as Ev;
    expect(last).toMatchObject({ type: "error", status: 413, code: "truncated" });
    expect(last.error).toContain("L'article est incomplet");
    expect(last.error).toContain("Rédiger la suite");
    expect(last.version).toMatchObject({ kind: "AI_GENERATION", label: "Génération incomplète (limite de longueur atteinte)" });
    expect((last.document as WritingDocumentDto).status).toBe("DRAFT");
    const generated = (await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION");
    expect(generated).toHaveLength(1);
    expect(generated[0].content).toContain("Long texte");
    expect(await statusOf(doc.id)).toBe("DRAFT");
    expect(ai.aiStream).toHaveBeenCalledTimes(1);
  });

  it("le statut d'un article incomplet est celui que l'écran reconnaît", () => {
    expect(ARTICLE_INCOMPLETE_STATUS).toBe(413);
  });

  it("sortie vide + limite atteinte : une relance (autre réglage du raisonnement) puis succès ; coûts des deux appels additionnés", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValueOnce(streamOf([], { truncated: true, costUsd: 0.0028 })).mockReturnValueOnce(streamOf(["<h2>Bulletin</h2><p>Texte relancé</p>"], { costUsd: 0.0031 }));
    const events = await readSse(await post(site.id, doc.id));
    expect(ai.aiStream).toHaveBeenCalledTimes(2);
    expect(ai.aiStream.mock.calls[1][0]).toMatchObject({ usage: "article", reasoning: "lowest", maxOutputTokens: article.articleTokenBudget(usableBrief(), "retry").total });
    const done = events.at(-1) as Ev;
    expect(done).toMatchObject({ type: "done", truncated: false, aborted: false, usage: { costUsd: 0.0059, attempts: 2 } });
    expect(done.version).toMatchObject({ kind: "AI_GENERATION", label: "Génération IA" });
    expect((done.document as WritingDocumentDto).content).toContain("Texte relancé");
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("sortie vide deux fois : événement error 502 en français, jamais done, aucune version, statut DRAFT", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValueOnce(streamOf([], { truncated: true, costUsd: 0.0028 })).mockReturnValueOnce(streamOf([], { truncated: true, costUsd: 0.0027 }));
    const events = await readSse(await post(site.id, doc.id));
    expect(ai.aiStream).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.type === "done")).toBe(false);
    const last = events.at(-1) as Ev;
    expect(last).toMatchObject({ type: "error", status: 502 });
    expect(last.error).toContain("L'IA n'a produit aucun texte");
    expect(last.error).toContain("Aucune version n'a été créée");
    expect(last.error).toContain("0,0055 $");
    expect((await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION")).toHaveLength(0);
    expect(await statusOf(doc.id)).toBe("DRAFT");
    const stored = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(stored.content).toBe(doc.content);
  });

  it("sortie vide sans limite atteinte : une relance aussi ; vide deux fois → error 502 au message neutre", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValueOnce(streamOf([], { costUsd: 0.0012 })).mockReturnValueOnce(streamOf([], { costUsd: 0.0011 }));
    const events = await readSse(await post(site.id, doc.id));
    expect(ai.aiStream).toHaveBeenCalledTimes(2);
    expect(ai.aiStream.mock.calls[1][0]).toMatchObject({ reasoning: "lowest" });
    expect(events.some((e) => e.type === "done")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "error", status: 502 });
    const message = (events.at(-1) as Ev).error as string;
    expect(message).toContain("L'IA n'a renvoyé aucun texte, même après une relance automatique");
    expect(message).not.toContain("limite de longueur");
    expect(message).toContain("0,0023 $");
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("sortie vide (motif stop) puis relance réussie : done avec l'article", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    ai.aiStream.mockReturnValueOnce(streamOf([], { costUsd: 0.0012 })).mockReturnValueOnce(streamOf(["<p>Texte relancé</p>"], { costUsd: 0.003 }));
    const events = await readSse(await post(site.id, doc.id));
    expect(ai.aiStream).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({ type: "done", usage: { costUsd: 0.0042, attempts: 2 } });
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

const get = (siteId: string, docId: string) =>
  route.GET(new NextRequest(`http://localhost/api/seo${path(siteId, docId)}`), ctx<Parameters<typeof route.GET>[1]>({ siteId, docId }));

type QuoteBody = { quote: { maxCostUsd: number; firstAttemptMaxCostUsd: number; maxOutputTokens: number; remainingUsd: number; capUsd: number; blocked: string | null; model: string } };

describe("GET /redaction/documents/[docId]/generer (devis)", () => {
  it("devis sans appel IA : coût maximal relance comprise, plafond restant, rien d'écrit", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const res = await get(site.id, doc.id);
    expect(res.status).toBe(200);
    const { quote } = (await res.json()) as QuoteBody;
    expect(quote.model).toBe("modele/test");
    expect(quote.firstAttemptMaxCostUsd).toBeGreaterThan(0);
    // Relance comprise : elle a sa propre limite (marge de raisonnement doublée), donc un peu plus que la première tentative.
    expect(quote.maxCostUsd).toBeGreaterThan(quote.firstAttemptMaxCostUsd * 2);
    expect(quote.maxCostUsd).toBeLessThan(quote.firstAttemptMaxCostUsd * 3);
    expect(quote.maxOutputTokens).toBe(article.articleTokenBudget(usableBrief()).total);
    expect(quote.capUsd).toBeGreaterThan(0);
    expect(quote.remainingUsd).toBe(quote.capUsd);
    expect(quote.blocked).toBeNull();
    expect(ai.aiStream).not.toHaveBeenCalled();
    expect(await db.prisma.seoAiSpend.count()).toBe(0);
    expect(await statusOf(doc.id)).toBe("DRAFT");
  });

  it("plafond insuffisant pour l'appel : blocked porte le message du refus", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const { quote: q0 } = (await (await get(site.id, doc.id)).json()) as QuoteBody;
    await db.prisma.seoAiSpend.create({ data: { month: new Date().toISOString().slice(0, 7), usage: "brief", model: "m", costUsd: q0.capUsd - q0.firstAttemptMaxCostUsd / 2 } });
    const { quote } = (await (await get(site.id, doc.id)).json()) as QuoteBody;
    expect(quote.blocked).toContain("Le plafond mensuel d'IA ne permet pas cette génération");
  });

  it("brief vide : 409 ; IA non configurée : 503 ; document inconnu : 404", async () => {
    const site = await mkSite();
    const empty = await createDoc(site.id, null);
    expect((await get(site.id, empty.id)).status).toBe(409);
    expect((await get(site.id, "inconnu")).status).toBe(404);
    ai.state = { configured: false, model: "modele/test", message: "L'IA n'est pas configurée." };
    const doc = await createDoc(site.id);
    expect((await get(site.id, doc.id)).status).toBe(503);
  });
});

describe("POST /redaction/documents/[docId]/generer avec le devis confirmé (maxCostUsd)", () => {
  it("montant confirmé = premier appel du devis : la génération part", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const { quote } = (await (await get(site.id, doc.id)).json()) as QuoteBody;
    ai.aiStream.mockReturnValue(streamOf(["<p>Texte</p>"]));
    const res = await post(site.id, doc.id, { maxCostUsd: quote.firstAttemptMaxCostUsd });
    expect(res.status).toBe(200);
    expect((await readSse(res)).at(-1)).toMatchObject({ type: "done" });
    expect(ai.aiStream).toHaveBeenCalledTimes(1);
  });

  it("estimation au lancement au-dessus du montant confirmé : 409 cost_changed en JSON avec le devis à jour, sans flux ni dépense", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    const { quote: before } = (await (await get(site.id, doc.id)).json()) as QuoteBody;
    // Le brief s'allonge entre le devis et le lancement : le premier appel coûte plus cher.
    const longer: ContentBrief = { ...usableBrief(), outline: Array.from({ length: 30 }, (_, i) => ({ level: 2 as const, title: `Partie ${i + 1} : une section plus détaillée du plan` })) };
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { brief: JSON.stringify(longer) } });

    const res = await post(site.id, doc.id, { maxCostUsd: before.firstAttemptMaxCostUsd });
    expect(res.status).toBe(409);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { error: string; code: string } & QuoteBody;
    expect(body.code).toBe("cost_changed");
    expect(body.error).toMatch(/^Le coût estimé a changé : /);
    expect(body.error).toContain("Rien n'a été lancé ni facturé");
    expect(body.quote.firstAttemptMaxCostUsd).toBeGreaterThan(before.firstAttemptMaxCostUsd);
    expect(body.quote.blocked).toBeNull();
    expect(ai.aiStream).not.toHaveBeenCalled();
    expect(await db.prisma.seoAiSpend.count()).toBe(0);
    expect(await statusOf(doc.id)).toBe("DRAFT");
    expect((await versionsOf(doc.id)).filter((v) => v.kind === "AI_GENERATION")).toHaveLength(0);

    // Le nouveau devis confirmé : la génération part.
    ai.aiStream.mockReturnValue(streamOf(["<p>Texte</p>"]));
    const again = await post(site.id, doc.id, { maxCostUsd: body.quote.firstAttemptMaxCostUsd });
    expect(again.status).toBe(200);
    await readSse(again);
  });

  it("montant 0 : 409 ; montant négatif ou illisible : 400 ; sans montant (superviseur, anciens appelants) : comportement inchangé", async () => {
    const site = await mkSite();
    const doc = await createDoc(site.id);
    expect((await post(site.id, doc.id, { maxCostUsd: 0 })).status).toBe(409);
    expect((await post(site.id, doc.id, { maxCostUsd: -1 })).status).toBe(400);
    expect((await post(site.id, doc.id, { maxCostUsd: "0,05" })).status).toBe(400);
    expect(ai.aiStream).not.toHaveBeenCalled();
    ai.aiStream.mockReturnValue(streamOf(["<p>Ok</p>"]));
    const res = await post(site.id, doc.id, {});
    expect(res.status).toBe(200);
    await readSse(res);
  });
});

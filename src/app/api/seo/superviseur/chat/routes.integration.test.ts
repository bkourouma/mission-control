import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatEventParser, type ChatEvent } from "@/lib/seo/chat/evenements";
import { ErreurMoteur } from "@/lib/seo/chat/moteur-types";
import { CHAT_LIMITS, DEFAULT_CHAT_MONTHLY_CAP_USD, DEFAULT_CHAT_TITLE } from "@/lib/seo/chat/types";

/**
 * Contrat HTTP des routes du chat avec le superviseur SEO, contre une VRAIE base SQLite temporaire (store réel). Le moteur et le
 * budget sont simulés pour isoler la couche HTTP ; la pile complète est dans `bout-en-bout.integration.test.ts`.
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

const moteur = vi.hoisted(() => ({
  preparerEnvoi: vi.fn(),
  abandonnerEnvoi: vi.fn(),
  executerEnvoi: vi.fn(),
  preparerDecision: vi.fn(),
  executerDecision: vi.fn(),
}));
vi.mock("@/lib/seo/chat/moteur", () => moteur);

// Registre : un seul outil connu (« lire_a »), pour vérifier le libellé et le repli sur le nom technique (« lire_b » n'existe plus).
vi.mock("@/lib/seo/chat/outils/registre", () => ({
  trouverOutil: (nom: string) => (nom === "lire_a" ? { nom: "lire_a", libelle: "Lecture A" } : undefined),
  outilsPourApi: () => [],
}));

const budget = vi.hoisted(() => ({ depenseMoisUsd: 1.5 }));
vi.mock("@/lib/seo/chat/budget", async () => {
  const store = await import("@/lib/seo/chat/store");
  return {
    lireEtatBudgetChat: async () => {
      const plafondUsd = await store.lirePlafondChatUsd();
      return { depenseMoisUsd: budget.depenseMoisUsd, plafondUsd, plafondAtteint: budget.depenseMoisUsd >= plafondUsd, depenseGlobaleUsd: 9, plafondGlobalUsd: 50 };
    },
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/seo/chat/store");
let etat: typeof import("./etat/route");
let liste: typeof import("./conversations/route");
let une: typeof import("./conversations/[id]/route");
let messages: typeof import("./conversations/[id]/messages/route");
let confirmer: typeof import("./conversations/[id]/appels/[appelId]/confirmer/route");
let refuser: typeof import("./conversations/[id]/appels/[appelId]/refuser/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-routes-"));
  const url = toUrl(join(dir, "routes.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  store = await import("@/lib/seo/chat/store");
  etat = await import("./etat/route");
  liste = await import("./conversations/route");
  une = await import("./conversations/[id]/route");
  messages = await import("./conversations/[id]/messages/route");
  confirmer = await import("./conversations/[id]/appels/[appelId]/confirmer/route");
  refuser = await import("./conversations/[id]/appels/[appelId]/refuser/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChatConversation.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
  await db.prisma.site.deleteMany();
  budget.depenseMoisUsd = 1.5;
  for (const f of Object.values(moteur)) f.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

const BASE = "http://localhost/api/seo/superviseur/chat";
const ctxId = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const ctxAppel = (id: string, appelId: string) => ({ params: Promise.resolve({ id, appelId }) }) as never;
const req = (path: string, method = "GET", corps?: unknown, init: RequestInit = {}) =>
  new NextRequest(BASE + path, { method, ...(corps !== undefined ? { body: typeof corps === "string" ? corps : JSON.stringify(corps) } : {}), ...init } as never);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

async function lireFlux(res: Response): Promise<ChatEvent[]> {
  const parser = new ChatEventParser();
  const texte = await res.text();
  return [...parser.push(texte), ...parser.flush()];
}
const enJson = async (res: Response) => ({ status: res.status, type: res.headers.get("content-type") ?? "", corps: await res.json() });

describe("GET et PUT /etat", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("CHAT_FOURNISSEUR", "");
  });

  it("renvoie l'état de l'IA et du budget", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "cle-de-test");
    vi.stubEnv("SEO_CHAT_MODEL", "fournisseur/modele-test");
    const res = await etat.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configure: true, modele: "fournisseur/modele-test", depenseMoisUsd: 1.5, plafondUsd: DEFAULT_CHAT_MONTHLY_CAP_USD, plafondAtteint: false });
  });

  it("IA non configurée : configure=false", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect((await (await etat.GET()).json()).configure).toBe(false);
  });

  it("PUT règle le plafond, null revient au défaut, invalide : 400", async () => {
    const r1 = await etat.PUT(req("/etat", "PUT", { plafondUsd: 2 }));
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ plafondUsd: 2, plafondAtteint: false });
    budget.depenseMoisUsd = 2;
    expect(await (await etat.PUT(req("/etat", "PUT", { plafondUsd: 2 }))).json()).toMatchObject({ plafondAtteint: true });
    const r2 = await etat.PUT(req("/etat", "PUT", { plafondUsd: null }));
    expect(await r2.json()).toMatchObject({ plafondUsd: DEFAULT_CHAT_MONTHLY_CAP_USD });
    for (const corps of [{ plafondUsd: 0 }, { plafondUsd: -3 }, { plafondUsd: 100_000 }, { plafondUsd: "5" }, {}, "pas du json"]) {
      const r = await etat.PUT(req("/etat", "PUT", corps));
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ code: "VALIDATION", error: expect.any(String) });
    }
    expect(await store.lirePlafondChatUsd()).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
  });
});

describe("conversations : liste et création", () => {
  it("POST crée (201), titre par défaut si absent, vide ou corps vide", async () => {
    const r = await liste.POST(req("/conversations", "POST", { titre: "Mon sujet" }));
    expect(r.status).toBe(201);
    const { conversation } = await r.json();
    expect(conversation).toMatchObject({ title: "Mon sujet", siteId: null, archivedAt: null, lastMessageAt: null });
    expect(conversation.createdAt).toMatch(ISO);
    expect(conversation.updatedAt).toMatch(ISO);
    for (const corps of [{}, { titre: "" }, { titre: "   " }, { titre: null }, undefined]) {
      const x = await liste.POST(req("/conversations", "POST", corps));
      expect(x.status).toBe(201);
      expect((await x.json()).conversation.title).toBe(DEFAULT_CHAT_TITLE);
    }
  });

  it("POST : site inconnu 404, corps invalide 400", async () => {
    const r = await liste.POST(req("/conversations", "POST", { siteId: "inconnu" }));
    expect(await enJson(r)).toMatchObject({ status: 404, corps: { code: "INTROUVABLE" } });
    expect((await liste.POST(req("/conversations", "POST", "{oups"))).status).toBe(400);
    expect((await liste.POST(req("/conversations", "POST", { titre: 3 }))).status).toBe(400);
  });

  it("POST avec un site connu, puis filtres archivees et siteId", async () => {
    const site = await db.prisma.site.create({ data: { name: "Ex", domain: "ex.com", scopeValue: "ex.com" } });
    const a = (await (await liste.POST(req("/conversations", "POST", { titre: "A", siteId: site.id }))).json()).conversation;
    const b = (await (await liste.POST(req("/conversations", "POST", { titre: "B" }))).json()).conversation;
    const c = (await (await liste.POST(req("/conversations", "POST", { titre: "C" }))).json()).conversation;
    expect(a.siteId).toBe(site.id);
    await une.PATCH(req(`/conversations/${c.id}`, "PATCH", { archivee: true }), ctxId(c.id));

    const ids = async (q: string) => ((await (await liste.GET(req("/conversations" + q))).json()).conversations as Array<{ id: string }>).map((x) => x.id).sort();
    expect(await ids("")).toEqual([a.id, b.id].sort());
    expect(await ids("?archivees=0")).toEqual([a.id, b.id].sort());
    expect(await ids("?archivees=1")).toEqual([c.id]);
    expect(await ids(`?siteId=${site.id}`)).toEqual([a.id]);
    expect(await ids("?siteId=autre")).toEqual([]);
    expect((await liste.GET(req("/conversations?archivees=oui"))).status).toBe(400);
    const premiere = (await (await liste.GET(req("/conversations"))).json()).conversations[0];
    expect(premiere.createdAt).toMatch(ISO);
  });
});

describe("conversations : awaitingConfirmation (une requête groupée)", () => {
  it("vrai seulement pour un appel A_CONFIRMER non périmé", async () => {
    const a = await store.creerConversation({ titre: "Attend" });
    const b = await store.creerConversation({ titre: "Refusé" });
    const c = await store.creerConversation({ titre: "Sans appel" });
    const ma = await store.ouvrirMessageAssistant(a.id, {});
    const mb = await store.ouvrirMessageAssistant(b.id, {});
    const nouveau = (messageId: string) =>
      store.enregistrerAppelOutil({ messageId, callId: "w", toolName: "lire_a", kind: "ECRITURE", entrees: {}, resume: "Écrire", statutInitial: "A_CONFIRMER", coutEstimeUsd: 0.5 });
    await nouveau(ma.id);
    const refuse = await nouveau(mb.id);
    await store.refuserAppelOutil(refuse.id, b.id);
    const res = await (await liste.GET(req("/conversations"))).json();
    const parId = Object.fromEntries((res.conversations as Array<{ id: string; awaitingConfirmation: boolean }>).map((x) => [x.id, x.awaitingConfirmation]));
    expect(parId).toEqual({ [a.id]: true, [b.id]: false, [c.id]: false });
    // Un appel périmé n'est plus « en attente ».
    await db.prisma.seoChatToolCall.updateMany({ where: { conversationId: a.id }, data: { createdAt: new Date(Date.now() - CHAT_LIMITS.confirmationTtlMs - 60_000) } });
    const apres = await (await liste.GET(req("/conversations"))).json();
    expect((apres.conversations as Array<{ id: string; awaitingConfirmation: boolean }>).find((x) => x.id === a.id)!.awaitingConfirmation).toBe(false);
  });
});

describe("conversation : lecture, modification, suppression", () => {
  it("GET : messages chronologiques avec appels triés par rang, dates ISO ; 404 si inconnue", async () => {
    const conv = await store.creerConversation({ titre: "Fil" });
    const u = await store.ajouterMessageUtilisateur(conv.id, "Bonjour");
    const m = await store.ouvrirMessageAssistant(conv.id, { model: "x/y" });
    await store.enregistrerAppelOutil({ messageId: m.id, callId: "c2", rank: 1, toolName: "lire_b", kind: "LECTURE", entrees: {}, resume: "B", statutInitial: "EN_COURS" });
    await store.enregistrerAppelOutil({ messageId: m.id, callId: "c1", rank: 0, toolName: "lire_a", kind: "LECTURE", entrees: { a: 1 }, resume: "A", statutInitial: "EN_COURS" });
    const res = await une.GET(req(`/conversations/${conv.id}`), ctxId(conv.id));
    expect(res.status).toBe(200);
    const corps = await res.json();
    expect(corps.conversation.id).toBe(conv.id);
    expect(corps.messages.map((x: { id: string }) => x.id)).toEqual([u.id, m.id]);
    expect(corps.messages[0].appels).toEqual([]);
    expect(corps.messages[1].appels.map((a: { toolName: string }) => a.toolName)).toEqual(["lire_a", "lire_b"]);
    expect(corps.messages[1].appels[0]).toMatchObject({ inputs: { a: 1 }, status: "EN_COURS", confirmedAt: null, finishedAt: null, label: "Lecture A" });
    expect(corps.messages[1].appels[1].label).toBe("lire_b"); // outil retiré du registre : repli sur le nom technique
    expect(corps.messages[1].appels[0].createdAt).toMatch(ISO);
    expect(corps.messages[0].createdAt).toMatch(ISO);
    expect(corps.messages[1].finishedAt).toBeNull();

    const inconnue = await une.GET(req("/conversations/nope"), ctxId("nope"));
    expect(await enJson(inconnue)).toMatchObject({ status: 404, corps: { code: "INTROUVABLE" } });
  });

  it("PATCH : titre, archivage, désarchivage, corps vide 400, titre vide 400, 404", async () => {
    const conv = await store.creerConversation({});
    const patch = (corps: unknown, id = conv.id) => une.PATCH(req(`/conversations/${id}`, "PATCH", corps), ctxId(id));
    const r1 = await patch({ titre: "  Renommé  " });
    expect((await r1.json()).conversation.title).toBe("Renommé");
    const r2 = await patch({ archivee: true });
    expect((await r2.json()).conversation.archivedAt).toMatch(ISO);
    const r3 = await patch({ titre: "Les deux", archivee: false });
    expect(await r3.json()).toMatchObject({ conversation: { title: "Les deux", archivedAt: null } });
    for (const corps of [{}, { titre: "" }, { titre: "  " }, { archivee: "oui" }]) expect((await patch(corps)).status).toBe(400);
    expect((await une.PATCH(req("/conversations/x", "PATCH", "{oups"), ctxId("x"))).status).toBe(400);
    expect(await enJson(await patch({ titre: "x" }, "inconnue"))).toMatchObject({ status: 404, corps: { code: "INTROUVABLE" } });
  });

  it("DELETE : { ok: true } puis 404 ; les messages disparaissent avec elle", async () => {
    const conv = await store.creerConversation({});
    await store.ajouterMessageUtilisateur(conv.id, "Salut");
    const r = await une.DELETE(req(`/conversations/${conv.id}`, "DELETE"), ctxId(conv.id));
    expect(await r.json()).toEqual({ ok: true });
    expect(await db.prisma.seoChatMessage.count()).toBe(0);
    expect((await une.DELETE(req(`/conversations/${conv.id}`, "DELETE"), ctxId(conv.id))).status).toBe(404);
  });
});

describe("POST …/messages", () => {
  const envoyer = (id: string, corps: unknown, init: RequestInit = {}) => messages.POST(req(`/conversations/${id}/messages`, "POST", corps, init), ctxId(id));

  it("relaie les événements du moteur dans l'ordre, derrière un événement start", async () => {
    moteur.preparerEnvoi.mockResolvedValue({ conversation: { id: "c1" }, contenu: "Bonjour" });
    moteur.executerEnvoi.mockImplementation(async (_p: unknown, emettre: (e: ChatEvent) => void) => {
      emettre({ type: "message_start", messageId: "m1", conversationId: "c1", userMessageId: "u1" });
      emettre({ type: "delta", text: "Sal" });
      emettre({ type: "delta", text: "ut" });
      emettre({ type: "done", messageId: "m1", status: "TERMINE", costUsd: 0.01, inputTokens: 10, outputTokens: 2, title: null, awaitingConfirmation: false });
    });
    const res = await envoyer("c1", { contenu: "Bonjour" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const evenements = await lireFlux(res);
    expect(evenements.map((e) => e.type)).toEqual(["start", "message_start", "delta", "delta", "done"]);
    expect(moteur.preparerEnvoi).toHaveBeenCalledWith("c1", "Bonjour");
    expect(moteur.executerEnvoi.mock.calls[0][0]).toEqual({ conversation: { id: "c1" }, contenu: "Bonjour", piecesJointes: [] });
  });

  it("le corps invalide est refusé AVANT le flux (400 JSON), sans appeler le moteur", async () => {
    for (const corps of [{}, { contenu: "" }, { contenu: "   " }, { contenu: 12 }, { contenu: "a".repeat(CHAT_LIMITS.userMessageMaxChars + 1) }, "{oups", ""]) {
      const r = await envoyer("c1", corps);
      const { status, type, corps: c } = await enJson(r);
      expect(status).toBe(400);
      expect(type).toContain("application/json");
      expect(c).toMatchObject({ code: "VALIDATION", error: expect.any(String) });
    }
    expect(moteur.preparerEnvoi).not.toHaveBeenCalled();
  });

  it.each([
    ["MESSAGE_INVALIDE", 400],
    ["PLAFOND_ATTEINT", 402],
    ["CONVERSATION_INTROUVABLE", 404],
    ["REPONSE_EN_COURS", 409],
    ["CONVERSATION_ARCHIVEE", 409],
    ["IA_NON_CONFIGUREE", 503],
  ] as const)("ErreurMoteur %s -> %i en JSON, sans flux", async (code, status) => {
    moteur.preparerEnvoi.mockRejectedValue(new ErreurMoteur(code, "Message en français."));
    const res = await envoyer("c1", { contenu: "Bonjour" });
    expect(res.status).toBe(status);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Message en français.", code });
    expect(moteur.executerEnvoi).not.toHaveBeenCalled();
  });

  it("une exception inattendue : 500 générique, détail dans les journaux seulement", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    moteur.preparerEnvoi.mockRejectedValue(new Error("clé sk-secret introuvable"));
    const res = await envoyer("c1", { contenu: "Bonjour" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Erreur interne du serveur.", code: "ERREUR" });
    spy.mockRestore();
  });

  it("l'annulation de la requête transmet un signal annulé au moteur", async () => {
    moteur.preparerEnvoi.mockResolvedValue({ conversation: { id: "c1" }, contenu: "x" });
    let signalRecu: AbortSignal | undefined;
    const fini = new Promise<void>((resolve) => {
      moteur.executerEnvoi.mockImplementation(async (_p: unknown, _e: unknown, options: { signal: AbortSignal }) => {
        signalRecu = options.signal;
        await new Promise<void>((r) => options.signal.addEventListener("abort", () => r(), { once: true }));
        resolve();
      });
    });
    const ac = new AbortController();
    const res = await envoyer("c1", { contenu: "x" }, { signal: ac.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await vi.waitFor(() => expect(signalRecu).toBeDefined());
    expect(signalRecu!.aborted).toBe(false);
    ac.abort();
    await fini;
    expect(signalRecu!.aborted).toBe(true);
  });
});

describe.each([
  { nom: "confirmer", route: () => confirmer, decision: "CONFIRMER" },
  { nom: "refuser", route: () => refuser, decision: "REFUSER" },
] as const)("POST …/appels/[appelId]/$nom", ({ nom, route, decision }) => {
  const poster = (id = "c1", appelId = "a1", init: RequestInit = {}) => route().POST(req(`/conversations/${id}/appels/${appelId}/${nom}`, "POST", undefined, init), ctxAppel(id, appelId));

  it("prépare la décision attendue puis relaie le flux", async () => {
    moteur.preparerDecision.mockResolvedValue({ appel: { id: "a1" }, decision });
    moteur.executerDecision.mockImplementation(async (_p: unknown, emettre: (e: ChatEvent) => void) => {
      emettre({ type: "tool_start", id: "a1", callId: "k", name: "lancer_audit", label: "Audit", kind: "ECRITURE" });
      emettre({ type: "tool_end", id: "a1", ok: true, summary: "Fait", errorCode: null });
      emettre({ type: "done", messageId: "m1", status: "TERMINE", costUsd: 0, inputTokens: 0, outputTokens: 0, title: null, awaitingConfirmation: true });
    });
    const res = await poster();
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect((await lireFlux(res)).map((e) => e.type)).toEqual(["start", "tool_start", "tool_end", "done"]);
    expect(moteur.preparerDecision).toHaveBeenCalledWith("c1", "a1", decision);
  });

  it.each([
    ["APPEL_INTROUVABLE", 404],
    ["CONVERSATION_INTROUVABLE", 404],
    ["APPEL_DEJA_TRAITE", 409],
    ["APPEL_EXPIRE", 410],
  ] as const)("ErreurMoteur %s -> %i en JSON, sans flux", async (code, status) => {
    moteur.preparerDecision.mockRejectedValue(new ErreurMoteur(code, "Refus."));
    const res = await poster();
    expect(res.status).toBe(status);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Refus.", code });
    expect(moteur.executerDecision).not.toHaveBeenCalled();
  });

  it("l'annulation de la requête transmet le signal", async () => {
    moteur.preparerDecision.mockResolvedValue({ appel: { id: "a1" }, decision });
    let signalRecu: AbortSignal | undefined;
    const fini = new Promise<void>((resolve) => {
      moteur.executerDecision.mockImplementation(async (_p: unknown, _e: unknown, options: { signal: AbortSignal }) => {
        signalRecu = options.signal;
        await new Promise<void>((r) => options.signal.addEventListener("abort", () => r(), { once: true }));
        resolve();
      });
    });
    const ac = new AbortController();
    await poster("c1", "a1", { signal: ac.signal });
    await vi.waitFor(() => expect(signalRecu).toBeDefined());
    ac.abort();
    await fini;
    expect(signalRecu!.aborted).toBe(true);
  });
});

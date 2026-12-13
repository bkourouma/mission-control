import { ZodError } from "zod";
import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import {
  appelEnJson,
  conversationEnJson,
  corpsMessageSchema,
  corpsModificationConversationSchema,
  corpsPlafondSchema,
  erreurEnReponse,
  lireCorps,
  lireParametresListe,
  messageAvecAppelsEnJson,
} from "./http";
import { ErreurMoteur, type CodeErreurMoteur } from "./moteur-types";
import { ErreurStoreChat } from "./store";
import { CHAT_LIMITS, type ChatConversation, type ChatMessage, type ChatToolCall } from "./types";

const D = new Date("2026-12-12T10:00:00.000Z");
const conversation: ChatConversation = { id: "c1", title: "t", siteId: null, archivedAt: null, lastMessageAt: D, createdAt: D, updatedAt: D };
const message: ChatMessage = {
  id: "m1", conversationId: "c1", role: "ASSISTANT", content: "x", status: "TERMINE", model: null, inputTokens: 0, outputTokens: 0, costUsd: 0, errorMessage: null, createdAt: D, finishedAt: null,
};
const appel = (rank: number): ChatToolCall => ({
  id: "a" + rank, messageId: "m1", conversationId: "c1", callId: "k" + rank, rank, toolName: "t", kind: "LECTURE", inputs: {}, summary: "", status: "REUSSI", result: null,
  errorCode: null, errorMessage: null, estimatedCostUsd: null, confirmedCostCapUsd: null, actualCostUsd: null, siteId: null, createdAt: D, confirmedAt: null, finishedAt: D,
});
const req = (corps: string) => new Request("http://localhost/x", { method: "POST", body: corps });

describe("sérialisation", () => {
  it("convertit les dates en ISO et garde les null", () => {
    expect(conversationEnJson(conversation)).toMatchObject({ archivedAt: null, lastMessageAt: D.toISOString(), createdAt: D.toISOString(), updatedAt: D.toISOString() });
    expect(appelEnJson(appel(0))).toMatchObject({ createdAt: D.toISOString(), confirmedAt: null, finishedAt: D.toISOString() });
  });
  it("trie les appels par rang", () => {
    const m = messageAvecAppelsEnJson(message, [appel(2), appel(0), appel(1)]);
    expect(m.appels.map((a) => a.rank)).toEqual([0, 1, 2]);
    expect(m.finishedAt).toBeNull();
    expect(m.createdAt).toBe(D.toISOString());
  });
});

describe("erreurEnReponse", () => {
  it.each<[CodeErreurMoteur, number]>([
    ["MESSAGE_INVALIDE", 400], ["PLAFOND_ATTEINT", 402], ["CONVERSATION_INTROUVABLE", 404], ["APPEL_INTROUVABLE", 404], ["REPONSE_EN_COURS", 409],
    ["CONVERSATION_ARCHIVEE", 409], ["APPEL_DEJA_TRAITE", 409], ["APPEL_EXPIRE", 410], ["IA_NON_CONFIGUREE", 503],
  ])("ErreurMoteur %s -> %i", async (code, status) => {
    const res = erreurEnReponse(new ErreurMoteur(code, "msg"));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: "msg", code });
  });
  it("erreurs du store : 404 pour l'absent, 400 sinon", async () => {
    expect(erreurEnReponse(new ErreurStoreChat("SITE_INTROUVABLE", "s")).status).toBe(404);
    const r = erreurEnReponse(new ErreurStoreChat("PLAFOND_INVALIDE", "p"));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "p", code: "VALIDATION" });
  });
  it("HttpError et zod", async () => {
    expect(await erreurEnReponse(new HttpError(404, "x")).json()).toEqual({ error: "x", code: "INTROUVABLE" });
    expect(erreurEnReponse(new HttpError(418, "x")).status).toBe(418);
    const z = (() => { try { corpsMessageSchema.parse({}); } catch (e) { return e as ZodError; } throw new Error("x"); })();
    const r = erreurEnReponse(z);
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe("VALIDATION");
  });
  it("inconnu : 500 générique sans détail", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = erreurEnReponse(new Error("secret technique"));
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "Erreur interne du serveur.", code: "ERREUR" });
    expect(spy).toHaveBeenCalledTimes(1);
    const args = spy.mock.calls[0] ?? [];
    expect(args).toHaveLength(1);
    expect(typeof args[0]).toBe("string");
    expect(args[0]).toContain("Error");
    spy.mockRestore();
  });
});

describe("corps et paramètres", () => {
  it("message : refuse vide, absent, trop long, non texte", () => {
    expect(corpsMessageSchema.safeParse({ contenu: "Bonjour" }).success).toBe(true);
    for (const v of [{}, { contenu: "" }, { contenu: "   " }, { contenu: 3 }, { contenu: "a".repeat(CHAT_LIMITS.userMessageMaxChars + 1) }]) {
      expect(corpsMessageSchema.safeParse(v).success).toBe(false);
    }
  });
  it("modification : au moins un champ, titre non vide", () => {
    expect(corpsModificationConversationSchema.safeParse({}).success).toBe(false);
    expect(corpsModificationConversationSchema.safeParse({ titre: " " }).success).toBe(false);
    expect(corpsModificationConversationSchema.safeParse({ archivee: false }).success).toBe(true);
    expect(corpsModificationConversationSchema.safeParse({ titre: "Nouveau" }).success).toBe(true);
  });
  it("plafond : nombre ou null seulement", () => {
    expect(corpsPlafondSchema.safeParse({ plafondUsd: null }).success).toBe(true);
    expect(corpsPlafondSchema.safeParse({ plafondUsd: 5 }).success).toBe(true);
    expect(corpsPlafondSchema.safeParse({ plafondUsd: "5" }).success).toBe(false);
    expect(corpsPlafondSchema.safeParse({}).success).toBe(false);
  });
  it("lireCorps : JSON invalide ou vide -> HttpError 400, vide accepté si facultatif", async () => {
    await expect(lireCorps(req("{oups"), corpsPlafondSchema)).rejects.toBeInstanceOf(HttpError);
    await expect(lireCorps(req(""), corpsPlafondSchema)).rejects.toBeInstanceOf(HttpError);
    await expect(lireCorps(req(""), corpsPlafondSchema.partial(), { facultatif: true })).resolves.toEqual({});
  });
  it("lireCorps : corps de plus de 64 Ko -> 413 sans analyse (déclaré ou en flux)", async () => {
    const gros = JSON.stringify({ plafondUsd: 1, x: "a".repeat(70 * 1024) });
    const e1 = await lireCorps(new Request("http://x/", { method: "POST", body: gros }), corpsPlafondSchema).catch((e) => e);
    expect(e1).toBeInstanceOf(HttpError);
    expect((e1 as HttpError).status).toBe(413);
    const flux = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(40 * 1024));
        c.enqueue(new Uint8Array(40 * 1024));
        c.close();
      },
    });
    const e2 = await lireCorps(new Request("http://x/", { method: "POST", body: flux, duplex: "half" } as RequestInit), corpsPlafondSchema).catch((e) => e);
    expect((e2 as HttpError).status).toBe(413);
    const r = erreurEnReponse(e1);
    expect(r.status).toBe(413);
    expect((await r.json()).code).toBe("CORPS_TROP_GRAND");
  });
  it("paramètres de liste", () => {
    expect(lireParametresListe(new URL("http://x/y"))).toEqual({ archivees: false });
    expect(lireParametresListe(new URL("http://x/y?archivees=1&siteId=s1"))).toEqual({ archivees: true, siteId: "s1" });
    expect(lireParametresListe(new URL("http://x/y?siteId="))).toEqual({ archivees: false });
    expect(() => lireParametresListe(new URL("http://x/y?archivees=oui"))).toThrow(ZodError);
  });
});

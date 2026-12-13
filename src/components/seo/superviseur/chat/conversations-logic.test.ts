import { describe, expect, it } from "vitest";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { CentreSiteRef } from "../centre/centre-sites";
import type { ChatConversationDto } from "./chat-types";
import {
  conversationsVisibles,
  corpsCreation,
  creationValide,
  estSelectionnee,
  hrefConversation,
  libellePortee,
  messageErreurAction,
  sitesSelectionnables,
  trierConversations,
  validerTitre,
} from "./conversations-logic";

const conv = (o: Partial<ChatConversationDto> = {}): ChatConversationDto => ({
  id: "c1",
  title: "Titre",
  siteId: null,
  awaitingConfirmation: false,
  archivedAt: null,
  lastMessageAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...o,
});
const site = (o: Partial<CentreSiteRef>): CentreSiteRef => ({ id: "s", name: "Site", domain: "a.fr", archived: false, ...o });

describe("tri", () => {
  it("trie par lastMessageAt ?? createdAt décroissant sans modifier l'entrée", () => {
    const a = conv({ id: "a", createdAt: "2026-12-01T00:00:00Z" });
    const b = conv({ id: "b", createdAt: "2026-11-01T00:00:00Z", lastMessageAt: "2026-12-05T00:00:00Z" });
    const c = conv({ id: "c", createdAt: "2026-12-03T00:00:00Z" });
    const entree = [a, b, c];
    expect(trierConversations(entree).map((x) => x.id)).toEqual(["b", "c", "a"]);
    expect(entree.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("sépare archivées et non archivées", () => {
    const l = [conv({ id: "a" }), conv({ id: "b", archivedAt: "2026-12-02T00:00:00Z" })];
    expect(conversationsVisibles(l, false).map((x) => x.id)).toEqual(["a"]);
    expect(conversationsVisibles(l, true).map((x) => x.id)).toEqual(["b"]);
  });
});

describe("portée et sites", () => {
  const sites = [site({ id: "s1", name: "Zèbre" }), site({ id: "s2", name: "Alpha" }), site({ id: "s3", name: "Vieux", archived: true }), site({ id: "s4", name: "Écureuil" })];
  it("libellé de portée", () => {
    expect(libellePortee(conv(), sites)).toBe("Tous les sites");
    expect(libellePortee(conv({ siteId: "s1" }), sites)).toBe("Zèbre");
    expect(libellePortee(conv({ siteId: "inconnu" }), sites)).toBe("inconnu");
  });
  it("sites sélectionnables : non archivés, triés en français", () => {
    expect(sitesSelectionnables(sites).map((s) => s.id)).toEqual(["s2", "s4", "s1"]);
    expect(sitesSelectionnables(undefined)).toEqual([]);
  });
});

describe("titre", () => {
  it("nettoie et accepte", () => {
    expect(validerTitre("  Mon   audit \n SEO ")).toEqual({ ok: true, titre: "Mon audit SEO" });
  });
  it("refuse le vide", () => {
    expect(validerTitre("   ").ok).toBe(false);
  });
  it("accepte la limite, refuse au-delà", () => {
    expect(validerTitre("a".repeat(CHAT_LIMITS.titleMaxChars)).ok).toBe(true);
    expect(validerTitre("a".repeat(CHAT_LIMITS.titleMaxChars + 1)).ok).toBe(false);
  });
});

describe("création", () => {
  it("validité et corps", () => {
    expect(creationValide("tous", "")).toBe(true);
    expect(creationValide("site", "")).toBe(false);
    expect(creationValide("site", "s1")).toBe(true);
    expect(corpsCreation("tous", "s1")).toEqual({ siteId: null });
    expect(corpsCreation("site", "s1")).toEqual({ siteId: "s1" });
    expect(corpsCreation("site", "")).toEqual({ siteId: null });
  });
});

describe("sélection, adresse, erreurs", () => {
  it("estSelectionnee", () => {
    expect(estSelectionnee("a", "a")).toBe(true);
    expect(estSelectionnee("a", "b")).toBe(false);
    expect(estSelectionnee("a", null)).toBe(false);
  });
  it("hrefConversation conserve les autres paramètres et remplace c", () => {
    expect(hrefConversation("x")).toBe("?vue=discussion&c=x");
    expect(hrefConversation("x", "vue=discussion&c=old&site=s1")).toBe("?vue=discussion&site=s1&c=x");
    expect(hrefConversation("x", new URLSearchParams("a=1"))).toBe("?a=1&vue=discussion&c=x");
  });
  it("messageErreurAction", () => {
    expect(messageErreurAction(new Error("Boum"))).toBe("Boum");
    expect(messageErreurAction("x")).toContain("a échoué");
  });
});

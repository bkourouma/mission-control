import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let params = new URLSearchParams();
const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => params,
  usePathname: () => "/seo/superviseur",
}));

import { ChatScreen } from "./chat-screen";
import { conversationDepuisParams, hrefSansConversation, hrefVersConversation } from "./use-chat-discussion";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/\u00a0/g, " ").replace(/&#x27;/g, "'");

function rendre() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return html(createElement(QueryClientProvider, { client }, createElement(ChatScreen)));
}

beforeEach(() => {
  params = new URLSearchParams();
  replace.mockClear();
});

describe("ChatScreen : rendu statique sans conversation", () => {
  it("montre l'accueil, les exemples, la saisie utilisable et le panneau des conversations", () => {
    const out = rendre();
    expect(out).toContain("Discutez avec le superviseur SEO");
    expect(out).toContain("Pour commencer");
    expect(out).toContain("Lance un audit technique de");
    expect(out).toContain("Nouvelle discussion");
    expect(out).toContain('aria-label="Conversations"');
    expect(out).toContain("Votre message");
    expect(out).toContain("Envoyer");
    // Sans conversation, la saisie n'est pas bloquée : elle crée la discussion à l'envoi.
    expect(out).not.toContain("Choisissez ou créez une discussion pour écrire");
    expect(out).not.toMatch(/<textarea[^>]*\sdisabled=/);
  });

  it("n'affiche ni erreur de chargement ni squelette de fil", () => {
    const out = rendre();
    expect(out).not.toContain("Cette discussion n'existe plus");
    expect(out).not.toContain("Chargement de la discussion");
  });

  it("avec une conversation dans l'adresse, montre le chargement du fil (détail non arrivé)", () => {
    params = new URLSearchParams("vue=discussion&c=conv-1");
    const out = rendre();
    expect(out).toContain("Chargement de la discussion");
    expect(out).not.toContain("Discutez avec le superviseur SEO");
  });
});

describe("adresse de la conversation", () => {
  it("lit le paramètre c, nul si absent ou vide", () => {
    expect(conversationDepuisParams(new URLSearchParams("c=abc"))).toBe("abc");
    expect(conversationDepuisParams(new URLSearchParams(""))).toBeNull();
    expect(conversationDepuisParams(new URLSearchParams("c=%20"))).toBeNull();
  });

  it("construit l'adresse d'une conversation en gardant les autres paramètres", () => {
    expect(hrefVersConversation("/seo/superviseur", "x1", "foo=1&c=old")).toBe("/seo/superviseur?foo=1&vue=discussion&c=x1");
  });

  it("retire c sans toucher au reste", () => {
    expect(hrefSansConversation("/seo/superviseur", "vue=discussion&c=x1")).toBe("/seo/superviseur?vue=discussion");
    expect(hrefSansConversation("/seo/superviseur", "c=x1")).toBe("/seo/superviseur");
  });
});

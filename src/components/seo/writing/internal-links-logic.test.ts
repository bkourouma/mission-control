import { describe, expect, it } from "vitest";
import type { IncomingLinkSuggestion, OutgoingLinkSuggestion } from "@/lib/seo/writing/internal-links";
import type { InternalLinksResponse } from "./api-types";
import {
  INCOMING_NOTE,
  NO_AUDIT_MESSAGE,
  PASSAGE_CHANGED_MESSAGE,
  analyzeLabel,
  auditSummary,
  buildInternalLinksRequest,
  displayUrl,
  hasNoSuggestions,
  incomingAnchors,
  insertSuggestion,
  knownUrlsOf,
  knownUrlsTruncatedOf,
  scoreLabel,
  splitPassage,
  suggestionKey,
} from "./internal-links-logic";

function outgoing(overrides: Partial<OutgoingLinkSuggestion> = {}): OutgoingLinkSuggestion {
  return {
    url: "https://exemple.fr/blog/backlinks",
    title: "Backlinks",
    score: 72.4,
    anchor: "backlinks",
    passage: "Les backlinks restent un signal fort.",
    blockIndex: 0,
    blockOffset: 4,
    passageOffset: 0,
    anchorOffset: 4,
    fromTrackedKeyword: true,
    ...overrides,
  };
}

function response(overrides: Partial<InternalLinksResponse> = {}): InternalLinksResponse {
  return { status: "ok", auditFinishedAt: "2026-11-12T09:30:00.000Z", pageCount: 248, truncated: false, outgoing: [], incoming: [], knownUrls: ["https://exemple.fr/a"], alreadyLinkedUrls: [], ...overrides };
}

describe("requête", () => {
  it("envoie le texte courant et le titre", () => {
    expect(buildInternalLinksRequest("<p>Texte</p>", "Mon titre")).toEqual({ html: "<p>Texte</p>", title: "Mon titre" });
  });
  it("omet un titre vide : le serveur reprend celui du document", () => {
    expect(buildInternalLinksRequest("<p>Texte</p>", "   ")).toEqual({ html: "<p>Texte</p>" });
  });
});

describe("insertion d'un lien", () => {
  const html = "<p>Les backlinks restent un signal fort.</p><p>Autre paragraphe.</p>";
  it("réussit : le lien est inséré dans le texte courant, le reste est intact", () => {
    const result = insertSuggestion(html, outgoing());
    expect(result).toEqual({ ok: true, html: '<p>Les <a href="https://exemple.fr/blog/backlinks">backlinks</a> restent un signal fort.</p><p>Autre paragraphe.</p>' });
  });
  it("le passage a changé : message clair, aucune modification", () => {
    const result = insertSuggestion("<p>Un tout autre texte.</p>", outgoing());
    expect(result).toEqual({ ok: false, message: PASSAGE_CHANGED_MESSAGE });
    expect(PASSAGE_CHANGED_MESSAGE).toBe("Le passage a changé : actualisez les propositions.");
  });
  it("une ancre déjà liée n'est pas insérée une seconde fois", () => {
    const linked = '<p>Les <a href="/x">backlinks</a> restent un signal fort.</p>';
    expect(insertSuggestion(linked, outgoing())).toEqual({ ok: false, message: PASSAGE_CHANGED_MESSAGE });
  });
  it("la clé d'une suggestion dépend de la page et de l'ancre", () => {
    expect(suggestionKey(outgoing())).not.toBe(suggestionKey(outgoing({ anchor: "liens" })));
    expect(suggestionKey(outgoing())).toBe(suggestionKey(outgoing({ score: 10 })));
  });
});

describe("état du panneau", () => {
  it("n'envoie les adresses connues au contrôle SEO qu'avec une réponse « ok »", () => {
    expect(knownUrlsOf({ phase: "idle" })).toBeUndefined();
    expect(knownUrlsOf({ phase: "loading" })).toBeUndefined();
    expect(knownUrlsOf({ phase: "error", error: new Error("x") })).toBeUndefined();
    expect(knownUrlsOf({ phase: "done", result: response({ status: "no_audit", knownUrls: [] }) })).toBeUndefined();
    expect(knownUrlsOf({ phase: "done", result: response() })).toEqual(["https://exemple.fr/a"]);
  });
  it("signale un index tronqué seulement avec une réponse « ok » tronquée", () => {
    expect(knownUrlsTruncatedOf({ phase: "idle" })).toBe(false);
    expect(knownUrlsTruncatedOf({ phase: "done", result: response() })).toBe(false);
    expect(knownUrlsTruncatedOf({ phase: "done", result: response({ truncated: true }) })).toBe(true);
    expect(knownUrlsTruncatedOf({ phase: "done", result: response({ status: "no_audit", truncated: true, knownUrls: [] }) })).toBe(false);
  });
  it("libellé du bouton", () => {
    expect(analyzeLabel({ phase: "idle" })).toBe("Analyser les liens");
    expect(analyzeLabel({ phase: "done", result: response() })).toBe("Actualiser");
  });
  it("message sans audit", () => {
    expect(NO_AUDIT_MESSAGE).toBe("Ce site n'a pas encore d'audit terminé : lancez un audit pour connaître ses pages et recevoir des propositions de liens.");
  });
  it("aucune proposition seulement pour une réponse « ok » vide", () => {
    expect(hasNoSuggestions(response())).toBe(true);
    expect(hasNoSuggestions(response({ outgoing: [outgoing()] }))).toBe(false);
    expect(hasNoSuggestions(response({ status: "no_audit" }))).toBe(false);
  });
  it("précise que l'adresse de l'article n'est connue qu'à la publication", () => {
    expect(INCOMING_NOTE).toContain("n'est connue qu'une fois");
    expect(INCOMING_NOTE).toContain("pas modifiés automatiquement");
  });
});

describe("affichage", () => {
  it("résumé de l'audit : date en français et nombre de pages", () => {
    expect(auditSummary(response())).toBe("Dernier audit utilisé : 12 novembre 2026 · 248 pages");
    expect(auditSummary(response({ pageCount: 1 }))).toContain("1 page");
    expect(auditSummary(response({ pageCount: 2_000, truncated: true }))).toContain("(liste tronquée)");
    expect(auditSummary(response({ auditFinishedAt: null }))).toBe("248 pages");
  });
  it("découpe le passage autour de l'ancre", () => {
    expect(splitPassage(outgoing())).toEqual({ before: "Les ", anchor: "backlinks", after: " restent un signal fort." });
    expect(splitPassage(outgoing({ anchorOffset: 99 }))).toEqual({ before: "Les ", anchor: "backlinks", after: " restent un signal fort." });
    expect(splitPassage(outgoing({ anchor: "introuvable" }))).toEqual({ before: "Les backlinks restent un signal fort.", anchor: "", after: "" });
  });
  it("note de pertinence bornée", () => {
    expect(scoreLabel(72.4)).toBe("Pertinence 72 sur 100");
    expect(scoreLabel(250)).toBe("Pertinence 100 sur 100");
    expect(scoreLabel(Number.NaN)).toBe("Pertinence 0 sur 100");
  });
  it("adresse lisible", () => {
    expect(displayUrl("https://exemple.fr/blog/")).toBe("exemple.fr/blog");
  });
  it("ancres entrantes sans doublon ni vide", () => {
    const s: Pick<IncomingLinkSuggestion, "anchor" | "anchorAlternatives"> = { anchor: "audit seo", anchorAlternatives: ["audit seo", "", "auditer son site"] };
    expect(incomingAnchors(s)).toEqual(["audit seo", "auditer son site"]);
  });
});

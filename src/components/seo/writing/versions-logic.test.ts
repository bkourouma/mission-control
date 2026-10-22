import { describe, expect, it } from "vitest";
import type { WritingVersionSummary } from "@/lib/seo/writing/types";
import {
  MAX_VERSIONS, formatVersionDate, maxVersionsNote, originalVersionId, relativeTimeLabel, sortVersionsNewestFirst,
  truncatePreview, versionKindLabel, versionTitle, versionsErrorMessage, versionsListReducer, wordCountLabel, type VersionsListState,
} from "./versions-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function v(id: string, createdAt: string, label: string | null = null): WritingVersionSummary {
  return { id, documentId: "d", kind: "MANUAL_SAVE", label, title: "T", wordCount: 10, createdAt };
}

describe("formatVersionDate", () => {
  it("formate en français avec l'heure", () => {
    expect(norm(formatVersionDate("2026-10-22T14:32:00Z", "UTC"))).toBe("22 octobre 2026, 14 h 32");
    expect(norm(formatVersionDate("2026-01-01T00:05:00Z", "UTC"))).toBe("1 janvier 2026, 0 h 05");
  });
  it("renvoie un tiret pour une date illisible", () => {
    expect(formatVersionDate("n'importe quoi")).toBe("—");
  });
});

describe("relativeTimeLabel", () => {
  const now = new Date("2026-10-22T14:35:00Z");
  it("exprime la durée écoulée", () => {
    expect(relativeTimeLabel("2026-10-22T14:34:40Z", now)).toBe("à l'instant");
    expect(relativeTimeLabel("2026-10-22T14:32:00Z", now)).toBe("il y a 3 min");
    expect(relativeTimeLabel("2026-10-22T12:35:00Z", now)).toBe("il y a 2 h");
    expect(relativeTimeLabel("2026-10-17T14:35:00Z", now)).toBe("il y a 5 j");
    expect(relativeTimeLabel("2026-07-22T14:35:00Z", now)).toBe("il y a 3 mois");
    expect(relativeTimeLabel("2024-10-22T14:35:00Z", now)).toBe("il y a 2 ans");
    expect(relativeTimeLabel("2025-10-23T14:35:00Z", now)).toBe("il y a 11 mois");
    expect(relativeTimeLabel("2025-10-22T14:35:00Z", now)).toBe("il y a 1 an");
  });
  it("traite une date future comme immédiate et une date illisible comme inconnue", () => {
    expect(relativeTimeLabel("2026-10-22T16:00:00Z", now)).toBe("à l'instant");
    expect(relativeTimeLabel("?", now)).toBe("—");
  });
});

describe("tri et version d'origine", () => {
  it("trie du plus récent au plus ancien sans modifier la liste", () => {
    const list = [v("a", "2026-10-01T10:00:00Z"), v("c", "2026-10-03T10:00:00Z"), v("b", "2026-10-02T10:00:00Z")];
    expect(sortVersionsNewestFirst(list).map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(list.map((x) => x.id)).toEqual(["a", "c", "b"]);
  });
  it("à date égale, la reçue en dernier passe devant ; les dates illisibles sont les plus anciennes", () => {
    const list = [v("a", "2026-10-01T10:00:00Z"), v("b", "2026-10-01T10:00:00Z"), v("x", "?")];
    expect(sortVersionsNewestFirst(list).map((x) => x.id)).toEqual(["b", "a", "x"]);
  });
  it("trouve la version d'origine", () => {
    expect(originalVersionId([v("a", "2026-10-02T10:00:00Z"), v("b", "2026-10-01T10:00:00Z")])).toBe("b");
    expect(originalVersionId([])).toBeNull();
  });
});

describe("libellés", () => {
  it("type, titre, mots, limite", () => {
    expect(versionKindLabel("AI_GENERATION")).toBe("Génération IA");
    expect(versionTitle({ kind: "AI_COMMAND", label: "  Reformulation " })).toBe("Reformulation");
    expect(versionTitle({ kind: "AI_COMMAND", label: "   " })).toBe("Commande IA");
    expect(versionTitle({ kind: "MANUAL_SAVE", label: null })).toBe("Enregistrement manuel");
    expect(norm(wordCountLabel(1240))).toBe("1 240 mots");
    expect(wordCountLabel(1)).toBe("1 mot");
    expect(wordCountLabel(0)).toBe("0 mot");
    expect(wordCountLabel(Number.NaN)).toBe("0 mot");
    expect(MAX_VERSIONS).toBe(50);
    expect(maxVersionsNote()).toContain("50 versions");
  });
});

describe("truncatePreview", () => {
  it("laisse un texte court intact", () => {
    expect(truncatePreview("bonjour", 20)).toEqual({ text: "bonjour", truncated: false });
  });
  it("coupe sur un espace et ajoute des points de suspension", () => {
    const r = truncatePreview("un deux trois quatre cinq six sept huit", 20);
    expect(r.truncated).toBe(true);
    expect(r.text.endsWith("…")).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(21);
    expect(r.text).not.toMatch(/ …$/);
  });
  it("coupe net un texte sans espace", () => {
    expect(truncatePreview("a".repeat(50), 10).text).toBe(`${"a".repeat(10)}…`);
  });
});

describe("versionsListReducer", () => {
  const loading: VersionsListState = { phase: "loading" };
  it("charge et trie", () => {
    const next = versionsListReducer(loading, { type: "loaded", versions: [v("a", "2026-10-01T10:00:00Z"), v("b", "2026-10-02T10:00:00Z")] });
    expect(next.phase === "ready" && next.versions.map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("garde la liste pendant un rechargement, repasse en chargement après une erreur", () => {
    const ready = versionsListReducer(loading, { type: "loaded", versions: [v("a", "2026-10-01T10:00:00Z")] });
    expect(versionsListReducer(ready, { type: "start" })).toBe(ready);
    const failed = versionsListReducer(ready, { type: "failed", message: "Oups" });
    expect(failed).toEqual({ phase: "error", message: "Oups" });
    expect(versionsListReducer(failed, { type: "start" })).toEqual({ phase: "loading" });
  });
});

describe("versionsErrorMessage", () => {
  it("garde le message du serveur, sinon le repli", () => {
    expect(versionsErrorMessage(new Error("Document introuvable."), "Repli")).toBe("Document introuvable.");
    expect(versionsErrorMessage(new Error("Erreur 500"), "Repli")).toBe("Repli");
    expect(versionsErrorMessage(new Error(""), "Repli")).toBe("Repli");
    expect(versionsErrorMessage("x", "Repli")).toBe("Repli");
  });
});

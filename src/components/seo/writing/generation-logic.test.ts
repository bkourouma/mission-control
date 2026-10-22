import { describe, expect, it } from "vitest";
import {
  canStartGeneration,
  cleanGeneratedHtml,
  createProgressEmitter,
  finishLabel,
  generateButtonLabel,
  generationDisabledReason,
  progressLabel,
  replaceWarning,
} from "./generation-logic";

describe("activation", () => {
  it("brief prêt et pas en cours", () => {
    expect(canStartGeneration({ briefReady: true, running: false })).toBe(true);
    expect(canStartGeneration({ briefReady: false, running: false })).toBe(false);
    expect(canStartGeneration({ briefReady: true, running: true })).toBe(false);
  });
  it("explication quand le brief n'est pas prêt", () => {
    expect(generationDisabledReason({ briefReady: false })).toBe("Validez d'abord le brief");
    expect(generationDisabledReason({ briefReady: true })).toBeNull();
  });
});

describe("textes", () => {
  it("libellé du bouton", () => {
    expect(generateButtonLabel(false)).toBe("Générer l'article");
    expect(generateButtonLabel(true)).toBe("Régénérer l'article");
  });
  it("avertissement avant remplacement", () => {
    expect(replaceWarning().message).toContain("Une version de votre texte actuel est conservée dans l'historique");
  });
  it("état de progression", () => {
    expect(progressLabel("")).toBe("Rédaction en cours…");
    expect(progressLabel("<p>un deux trois</p>")).toBe("Rédaction en cours… 3 mots");
    expect(progressLabel("<p>un</p>")).toBe("Rédaction en cours… 1 mot");
    expect(finishLabel("done", "<p>un deux</p>")).toBe("Article généré : 2 mots.");
    expect(finishLabel("stopped", "<p>un deux</p>")).toBe("Génération arrêtée : 2 mots conservés.");
  });
});

describe("cleanGeneratedHtml", () => {
  it("laisse un HTML propre intact", () => expect(cleanGeneratedHtml("<h2>T</h2><p>a</p>")).toBe("<h2>T</h2><p>a</p>"));
  it("retire un bloc ```html complet", () => {
    expect(cleanGeneratedHtml("```html\n<p>a</p>\n```")).toBe("<p>a</p>");
    expect(cleanGeneratedHtml("\n```\n<p>a</p>\n```\n")).toBe("<p>a</p>");
  });
  it("gère un flux à moitié reçu", () => {
    expect(cleanGeneratedHtml("`")).toBe("");
    expect(cleanGeneratedHtml("```ht")).toBe("");
    expect(cleanGeneratedHtml("```html\n<p>a")).toBe("<p>a");
    expect(cleanGeneratedHtml("```html\n<p>a</p>\n``")).toBe("<p>a</p>");
  });
  it("chaîne vide", () => expect(cleanGeneratedHtml("")).toBe(""));
});

describe("createProgressEmitter", () => {
  it("limite la cadence et garde le dernier texte pour flush", () => {
    let t = 0;
    const seen: string[] = [];
    const e = createProgressEmitter((h) => seen.push(h), 250, () => t);
    e.push("a");
    t = 100;
    e.push("ab");
    t = 200;
    e.push("abc");
    expect(seen).toEqual(["a"]);
    t = 300;
    e.push("abcd");
    expect(seen).toEqual(["a", "abcd"]);
    t = 310;
    e.push("abcde");
    e.flush();
    expect(seen).toEqual(["a", "abcd", "abcde"]);
    e.flush();
    expect(seen).toHaveLength(3);
  });
});

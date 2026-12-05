import { describe, expect, it } from "vitest";
import type { PageSuggestion, WritingDocumentDto } from "@/lib/seo/writing/types";
import { emptyBrief } from "@/lib/seo/writing/types";
import {
  buildScoreInput,
  cleanUrl,
  correctionsCountLabel,
  domainWarning,
  editorHref,
  expectedDomainNote,
  groupSuggestions,
  hostOf,
  optimizePrefill,
  optimizeReducer,
  PREFILL_URL_MAX,
  suggestionCopyText,
  validateOptimizeForm,
} from "./optimize-logic";

const sug = (id: string, kind: PageSuggestion["kind"]): PageSuggestion => ({ id, kind, target: "t", proposal: ` p${id} `, reason: "r" });

describe("validateOptimizeForm", () => {
  it("accepte une adresse collée avec des espaces", () => {
    const r = validateOptimizeForm({ url: "  https://exemple.fr/page \n", keyword: "" });
    expect(r).toEqual({ ok: true, request: { url: "https://exemple.fr/page" } });
  });
  it("garde le mot-clé nettoyé", () => {
    const r = validateOptimizeForm({ url: "https://exemple.fr", keyword: "  audit seo " });
    expect(r.ok && r.request.keyword).toBe("audit seo");
  });
  it("refuse une adresse vide avec un message français", () => {
    const r = validateOptimizeForm({ url: "   ", keyword: "" });
    expect(r).toEqual({ ok: false, errors: { url: "Indiquez l'adresse de la page à optimiser." } });
  });
  it("refuse une adresse sans protocole ou javascript:", () => {
    for (const url of ["exemple.fr/page", "javascript:alert(1)", "ftp://exemple.fr"]) {
      const r = validateOptimizeForm({ url, keyword: "" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.url).toBe("L'adresse doit commencer par http:// ou https://.");
    }
  });
  it("refuse une adresse trop longue", () => {
    const r = validateOptimizeForm({ url: `https://exemple.fr/${"a".repeat(2100)}`, keyword: "" });
    expect(r.ok).toBe(false);
  });
  it("cleanUrl retire espaces insécables et de largeur nulle", () => {
    expect(cleanUrl(" https://a.fr​ ")).toBe("https://a.fr");
  });
});

describe("domaine", () => {
  it("hostOf ignore www", () => {
    expect(hostOf(" https://www.Exemple.fr/x ")).toBe("exemple.fr");
    expect(hostOf("pas une url")).toBeNull();
  });
  it("aucun avertissement pour le même domaine, www ou sous-domaine", () => {
    expect(domainWarning("https://exemple.fr/a", "exemple.fr")).toBeNull();
    expect(domainWarning("https://www.exemple.fr/a", "exemple.fr")).toBeNull();
    expect(domainWarning("https://blog.exemple.fr/a", "https://www.exemple.fr/")).toBeNull();
  });
  it("avertit pour un domaine différent, en citant les deux", () => {
    const w = domainWarning("https://autre.com/a", "exemple.fr");
    expect(w).toContain("autre.com");
    expect(w).toContain("exemple.fr");
  });
  it("pas de faux négatif sur un suffixe trompeur", () => {
    expect(domainWarning("https://monexemple.fr/a", "exemple.fr")).not.toBeNull();
  });
  it("silencieux si l'adresse est illisible ou le domaine inconnu", () => {
    expect(domainWarning("xx", "exemple.fr")).toBeNull();
    expect(domainWarning("https://a.fr", "")).toBeNull();
  });
  it("rappelle le domaine attendu", () => {
    expect(expectedDomainNote("exemple.fr")).toContain("exemple.fr");
    expect(expectedDomainNote("")).not.toContain("()");
  });
});

describe("corrections", () => {
  it("regroupe par type dans l'ordre du contrat, sans type vide", () => {
    const groups = groupSuggestions([sug("1", "content"), sug("2", "title"), sug("3", "content"), sug("4", "description")]);
    expect(groups.map((g) => [g.kind, g.label, g.count])).toEqual([
      ["title", "Titre", 1],
      ["description", "Meta description", 1],
      ["content", "Contenu", 2],
    ]);
    expect(groups[2].items.map((i) => i.id)).toEqual(["1", "3"]);
  });
  it("liste vide", () => {
    expect(groupSuggestions([])).toEqual([]);
  });
  it("compteur et texte copié", () => {
    expect(correctionsCountLabel(1)).toBe("1 correction");
    expect(correctionsCountLabel(3)).toBe("3 corrections");
    expect(suggestionCopyText(sug("9", "title"))).toBe("p9");
  });
});

describe("buildScoreInput et lien", () => {
  const doc = { id: "d 1", keyword: "audit", title: "T", content: "<p>x</p>", brief: emptyBrief("audit") } as WritingDocumentDto;
  it("reprend le document et le domaine du site", () => {
    const input = buildScoreInput(doc, "exemple.fr");
    expect(input).toMatchObject({ html: "<p>x</p>", title: "T", keyword: "audit", siteDomain: "exemple.fr" });
    expect(input.brief).toBe(doc.brief);
  });
  it("brief vide si le document n'en a pas", () => {
    const input = buildScoreInput({ ...doc, brief: undefined as never }, "exemple.fr");
    expect(input.brief).toEqual(emptyBrief("audit"));
  });
  it("lien de l'éditeur", () => {
    expect(editorHref("s1", "d 1")).toBe("/seo/s1/redaction/d%201");
  });
});

describe("optimizeReducer", () => {
  const result = { document: {} as WritingDocumentDto, suggestions: [] };
  it("parcours normal", () => {
    let s = optimizeReducer({ phase: "idle" }, { type: "start" });
    expect(s.phase).toBe("running");
    s = optimizeReducer(s, { type: "success", result });
    expect(s).toEqual({ phase: "done", result });
  });
  it("erreur et annulation", () => {
    const running = optimizeReducer({ phase: "idle" }, { type: "start" });
    expect(optimizeReducer(running, { type: "failure", error: "e" })).toEqual({ phase: "error", error: "e" });
    expect(optimizeReducer(running, { type: "cancel" })).toEqual({ phase: "idle" });
  });
  it("une réponse tardive après annulation est ignorée", () => {
    const idle = optimizeReducer({ phase: "running" }, { type: "cancel" });
    expect(optimizeReducer(idle, { type: "success", result })).toBe(idle);
  });
});

describe("optimizePrefill (lien « Optimiser cette page »)", () => {
  it("reprend une adresse http(s) et un mot-clé valides", () => {
    expect(optimizePrefill({ url: " https://exemple.fr/page?x=1 ", motcle: "  assurance   auto " })).toEqual({ url: "https://exemple.fr/page?x=1", keyword: "assurance auto" });
  });
  it("sans paramètre : champs vides", () => {
    expect(optimizePrefill({})).toEqual({ url: "", keyword: "" });
    expect(optimizePrefill(undefined)).toEqual({ url: "", keyword: "" });
  });
  it("refuse les adresses non http(s) ou trop longues", () => {
    expect(optimizePrefill({ url: "javascript:alert(1)" }).url).toBe("");
    expect(optimizePrefill({ url: "ftp://exemple.fr/a" }).url).toBe("");
    expect(optimizePrefill({ url: "exemple.fr/page" }).url).toBe("");
    expect(optimizePrefill({ url: `https://exemple.fr/${"a".repeat(PREFILL_URL_MAX)}` }).url).toBe("");
  });
  it("refuse un mot-clé trop long et les paramètres répétés", () => {
    expect(optimizePrefill({ motcle: "m".repeat(201) }).keyword).toBe("");
    expect(optimizePrefill({ url: ["https://a.fr", "https://b.fr"], motcle: ["a", "b"] })).toEqual({ url: "", keyword: "" });
  });
});

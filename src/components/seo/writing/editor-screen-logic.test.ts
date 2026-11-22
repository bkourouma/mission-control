import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { analyzeContent } from "@/lib/seo/writing/scoring";
import { emptyBrief, type ContentBrief } from "@/lib/seo/writing/types";
import type { ComputeAnalysis, ComputeScores } from "./api-types";
import {
  AUTOSAVE_DELAY_MS,
  SCORES_DEBOUNCE_MS,
  changedFields,
  documentHeading,
  formatClock,
  highlightSourceOf,
  isBriefReady,
  isDirty,
  loadErrorMessage,
  needsPreGenerationVersion,
  resolveCompute,
  resolveGeneration,
  sameLiveResult,
  saveStatusText,
  saveTone,
  shouldWarnBeforeUnload,
  snapshotOf,
  statusChoices,
  wordCountLabel,
  type DocumentSnapshot,
  type LiveResult,
} from "./editor-screen-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function brief(overrides: Partial<ContentBrief> = {}): ContentBrief {
  return { ...emptyBrief("chaudière"), ...overrides };
}
function snap(overrides: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return { title: "Titre", content: "<p>Texte</p>", status: "DRAFT", brief: brief(), ...overrides };
}
describe("délais", () => {
  it("enregistrement automatique à 30 s, notes à 250 ms", () => {
    expect(AUTOSAVE_DELAY_MS).toBe(30_000);
    expect(SCORES_DEBOUNCE_MS).toBe(250);
  });
});

describe("modifications à enregistrer", () => {
  it("rien n'a changé : pas de modification", () => {
    expect(changedFields(snap(), snap())).toBeNull();
    expect(isDirty(snap(), snap())).toBe(false);
  });
  it("seuls les champs modifiés sont envoyés", () => {
    expect(changedFields(snap(), snap({ title: "Autre" }))).toEqual({ title: "Autre" });
    expect(changedFields(snap(), snap({ content: "<p>Neuf</p>", status: "IN_REVIEW" }))).toEqual({ content: "<p>Neuf</p>", status: "IN_REVIEW" });
  });
  it("le brief est comparé par contenu, pas par identité", () => {
    expect(changedFields(snap(), snap({ brief: brief() }))).toBeNull();
    const changed = brief({ questions: ["Combien ça coûte ?"] });
    expect(changedFields(snap(), snap({ brief: changed }))).toEqual({ brief: changed });
  });
  it("revenir au texte enregistré n'est plus une modification", () => {
    expect(isDirty(snap(), snap({ content: "<p>Autre</p>" }))).toBe(true);
    expect(isDirty(snap(), snap({ content: "<p>Texte</p>" }))).toBe(false);
  });
  it("le statut « génération en cours » n'est jamais envoyé", () => {
    expect(changedFields(snap(), snap({ status: "GENERATING" }))).toBeNull();
  });
  it("snapshotOf reprend les quatre champs", () => {
    const doc = { title: "T", content: "C", status: "VALIDATED" as const, brief: brief() };
    expect(snapshotOf({ ...doc })).toEqual(doc);
  });
  it("avertissement avant de quitter : modifications ou enregistrement en cours", () => {
    expect(shouldWarnBeforeUnload({ dirty: true, saving: false })).toBe(true);
    expect(shouldWarnBeforeUnload({ dirty: false, saving: true })).toBe(true);
    expect(shouldWarnBeforeUnload({ dirty: false, saving: false })).toBe(false);
  });
});

describe("état d'enregistrement", () => {
  const at = new Date(2026, 9, 22, 14, 32, 5).getTime();
  const base = { dirty: false, saving: false, failed: false, savedAt: null as number | null };
  it("heure locale sur deux chiffres", () => {
    expect(formatClock(at)).toBe("14:32");
    expect(formatClock(new Date(2026, 0, 2, 7, 5).getTime())).toBe("07:05");
  });
  it("enregistré", () => {
    expect(saveStatusText({ ...base, savedAt: at })).toBe("Enregistré à 14:32");
    expect(saveTone({ ...base, savedAt: at })).toBe("saved");
  });
  it("modifications non enregistrées, même après un enregistrement", () => {
    expect(saveStatusText({ ...base, dirty: true, savedAt: at })).toBe("Modifications non enregistrées");
    expect(saveTone({ ...base, dirty: true })).toBe("dirty");
  });
  it("enregistrement en cours prime sur le reste", () => {
    expect(saveStatusText({ ...base, saving: true, dirty: true, failed: true })).toBe("Enregistrement en cours…");
  });
  it("échec", () => {
    expect(saveStatusText({ ...base, failed: true, dirty: true })).toContain("Échec de l'enregistrement");
    expect(saveTone({ ...base, failed: true })).toBe("failed");
  });
  it("ni modification ni enregistrement : aucune modification", () => {
    expect(saveStatusText(base)).toBe("Aucune modification");
    expect(saveTone(base)).toBe("idle");
  });
});

describe("libellés", () => {
  it("compteur de mots : singulier, pluriel, espace insécable", () => {
    expect(wordCountLabel(0)).toBe("0 mot");
    expect(wordCountLabel(1)).toBe("1 mot");
    expect(norm(wordCountLabel(1234))).toBe("1 234 mots");
    expect(wordCountLabel(Number.NaN)).toBe("0 mot");
    expect(wordCountLabel(-3)).toBe("0 mot");
  });
  it("titre vide : document sans titre", () => {
    expect(documentHeading("  ")).toBe("Document sans titre");
    expect(documentHeading(" Mon titre ")).toBe("Mon titre");
  });
  it("choix de statut : génération en cours seulement si c'est le statut actuel", () => {
    expect(statusChoices("DRAFT")).toEqual(["DRAFT", "IN_REVIEW", "VALIDATED"]);
    expect(statusChoices("GENERATING")).toEqual(["GENERATING", "DRAFT", "IN_REVIEW", "VALIDATED"]);
  });
  it("message d'échec de chargement", () => {
    expect(loadErrorMessage(new ApiError(404, "Document introuvable."))).toContain("introuvable");
    expect(loadErrorMessage(new ApiError(500, "Erreur 500"))).toContain("Impossible de charger");
    expect(loadErrorMessage(new ApiError(500, "Base indisponible."))).toBe("Base indisponible.");
    expect(loadErrorMessage("x")).toContain("Impossible de charger");
  });
});

describe("calcul des notes de l'écran", () => {
  const input = { html: "<p>Une phrase simple.</p>", title: "T", keyword: "k", brief: brief(), siteDomain: "exemple.fr" };
  const analysis = analyzeContent({ html: input.html, brief: input.brief });
  const analyseur: ComputeAnalysis = () => analysis;
  const defaut: ComputeAnalysis = () => {
    throw new Error("ne doit pas être appelé");
  };
  it("le calcul avec détail est prioritaire", () => {
    const seul: ComputeScores = () => {
      throw new Error("ne doit pas être appelé");
    };
    expect(resolveCompute(defaut, seul, analyseur)(input)).toEqual({ scores: analysis.scores, details: analysis.details });
  });
  it("un calcul de notes seul donne des notes sans détail, donc sans surlignage", () => {
    const result = resolveCompute(defaut, () => analysis.scores)(input);
    expect(result.scores).toBe(analysis.scores);
    expect(result.details).toBeNull();
    expect(highlightSourceOf(result.details)).toBeNull();
  });
  it("sans fonction injectée, le calcul par défaut est utilisé", () => {
    expect(resolveCompute(analyseur)(input).details).toBe(analysis.details);
  });
  it("le résultat identique est conservé tel quel (pas de nouveau rendu ni de nouveau surlignage)", () => {
    const first: LiveResult = { scores: analysis.scores, details: analysis.details };
    const same: LiveResult = { scores: analysis.scores, details: analysis.details };
    expect(sameLiveResult(first, same)).toBe(first);
    expect(sameLiveResult(null, same)).toBe(same);
    const other = analyzeContent({ html: "<p>Autre texte.</p>", brief: brief() });
    const changed: LiveResult = { scores: other.scores, details: other.details };
    expect(sameLiveResult(first, changed)).toBe(changed);
  });
});

describe("surlignages", () => {
  const withTopics = brief({
    topics: [
      { id: "prix", label: "Prix", terms: ["tarif"], urls: [], pageCount: 1 },
      { id: "aides", label: "Aides", terms: ["subvention"], urls: [], pageCount: 1 },
    ],
  });
  it("aucun détail : aucune source de surlignage", () => {
    expect(highlightSourceOf(null)).toBeNull();
  });
  it("reprend les plages, le texte des blocs et l'ordre des sujets du moteur", () => {
    const { details } = analyzeContent({ html: "<h2>Le tarif</h2><p>Une subvention existe.</p>", brief: withTopics });
    const source = highlightSourceOf(details);
    expect(source?.topicIds).toEqual(["prix", "aides"]);
    expect(source?.blockTexts).toEqual(["Le tarif", "Une subvention existe."]);
    expect(source?.ranges).toBe(details.highlights);
  });
});

describe("brief prêt", () => {
  it("vrai avec au moins un sujet ou un plan", () => {
    expect(isBriefReady(brief())).toBe(false);
    expect(isBriefReady(brief({ topics: [{ id: "a", label: "A", terms: [], urls: [], pageCount: 0 }] }))).toBe(true);
    expect(isBriefReady(brief({ outline: [{ level: 2, title: "Intro" }] }))).toBe(true);
  });
});

describe("fin de génération", () => {
  it("texte produit : gardé, même si la génération est interrompue", () => {
    expect(resolveGeneration("<p>Début</p>", "<p>Ancien</p>")).toBe("<p>Début</p>");
  });
  it("rien produit : l'ancien texte revient", () => {
    expect(resolveGeneration("", "<p>Ancien</p>")).toBe("<p>Ancien</p>");
    expect(resolveGeneration("<p></p>", "<p>Ancien</p>")).toBe("<p>Ancien</p>");
  });
});

describe("version « Avant la génération »", () => {
  it("texte vide : pas de version", () => {
    expect(needsPreGenerationVersion("", null)).toBe(false);
    expect(needsPreGenerationVersion("<p></p>", null)).toBe(false);
  });
  it("premier essai avec du texte : une version", () => {
    expect(needsPreGenerationVersion("<p>Mon texte</p>", null)).toBe(true);
  });
  it("même texte que la dernière version créée avant une génération : pas de doublon", () => {
    expect(needsPreGenerationVersion("<p>Mon texte</p>", "<p>Mon texte</p>")).toBe(false);
  });
  it("texte modifié depuis : une nouvelle version", () => {
    expect(needsPreGenerationVersion("<p>Mon texte modifié</p>", "<p>Mon texte</p>")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { emptyBrief, type ContentBrief, type ContentScores, type HighlightedSentence } from "@/lib/seo/writing/types";
import {
  AUTOSAVE_DELAY_MS,
  SCORES_DEBOUNCE_MS,
  changedFields,
  documentAccess,
  documentHeading,
  formatClock,
  generationVersionLabel,
  isBriefReady,
  isDemoDocumentId,
  isDirty,
  loadErrorMessage,
  resolveGeneration,
  saveStatusText,
  saveTone,
  selectHighlights,
  shouldWarnBeforeUnload,
  snapshotOf,
  statusChoices,
  wordCountLabel,
  type DocumentSnapshot,
} from "./editor-screen-logic";
import { TOPIC_COLORS } from "./topic-colors";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function brief(overrides: Partial<ContentBrief> = {}): ContentBrief {
  return { ...emptyBrief("chaudière"), ...overrides };
}
function snap(overrides: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return { title: "Titre", content: "<p>Texte</p>", status: "DRAFT", brief: brief(), ...overrides };
}
function scoresWith(sentences: HighlightedSentence[]): ContentScores {
  return { topics: { sentences, missingTopicIds: [] } } as unknown as ContentScores;
}

describe("accès à la page", () => {
  it("reconnaît les identifiants de démonstration", () => {
    expect(isDemoDocumentId("demo-doc-1")).toBe(true);
    expect(isDemoDocumentId("cm123")).toBe(false);
    expect(isDemoDocumentId("Demo-doc")).toBe(false);
  });
  it("un document du site est affiché", () => {
    expect(documentAccess({ documentId: "cm1", belongsToSite: true, demoActive: false })).toBe("allow");
  });
  it("un document d'un autre site ou inexistant : 404", () => {
    expect(documentAccess({ documentId: "cm1", belongsToSite: false, demoActive: true })).toBe("not_found");
    expect(documentAccess({ documentId: "cm1", belongsToSite: false, demoActive: false })).toBe("not_found");
  });
  it("un identifiant de démonstration n'est admis que tant que la démonstration est active", () => {
    expect(documentAccess({ documentId: "demo-doc-1", belongsToSite: false, demoActive: true })).toBe("allow");
    expect(documentAccess({ documentId: "demo-doc-1", belongsToSite: false, demoActive: false })).toBe("not_found");
  });
});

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

describe("surlignages", () => {
  const withTopics = brief({
    topics: [
      { id: "prix", label: "Prix", terms: [], urls: [], pageCount: 1 },
      { id: "aides", label: "Aides", terms: [], urls: [], pageCount: 1 },
    ],
  });
  it("aucune note : aucune phrase", () => {
    expect(selectHighlights(null, withTopics)).toEqual([]);
  });
  it("garde les phrases d'un sujet, avec la couleur du sujet, et écarte les autres", () => {
    const result = selectHighlights(
      scoresWith([
        { start: 0, end: 5, text: "Un prix", topicId: "prix" },
        { start: 6, end: 12, text: "Autre.", topicId: null },
        { start: 13, end: 20, text: "Des aides", topicId: "aides" },
        { start: 21, end: 28, text: "Inconnu.", topicId: "disparu" },
      ]),
      withTopics,
    );
    expect(result.map((r) => r.text)).toEqual(["Un prix", "Des aides", "Inconnu."]);
    expect(result[0]).toEqual({ start: 0, end: 5, text: "Un prix", color: TOPIC_COLORS[0].highlight });
    expect(result[1].color).toBe(TOPIC_COLORS[1].highlight);
    // sujet retiré du brief entre-temps : couleur neutre, la phrase reste visible
    expect(result[2].color).toBe(TOPIC_COLORS[TOPIC_COLORS.length - 1].highlight);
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
  it("texte produit : gardé et enregistré, même si la génération est interrompue", () => {
    expect(resolveGeneration("<p>Début</p>", "<p>Ancien</p>")).toEqual({ content: "<p>Début</p>", persist: true });
  });
  it("rien produit : l'ancien texte revient et rien n'est enregistré", () => {
    expect(resolveGeneration("", "<p>Ancien</p>")).toEqual({ content: "<p>Ancien</p>", persist: false });
    expect(resolveGeneration("<p></p>", "<p>Ancien</p>")).toEqual({ content: "<p>Ancien</p>", persist: false });
  });
  it("libellé de la version", () => {
    expect(generationVersionLabel("done")).toBe("Génération de l'article");
    expect(generationVersionLabel("stopped")).toContain("incomplète");
    expect(generationVersionLabel("error")).toContain("incomplète");
  });
});

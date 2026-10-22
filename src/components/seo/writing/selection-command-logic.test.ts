import { describe, expect, it } from "vitest";
import { MAX_CONTEXT_LENGTH, MAX_QUESTION_LENGTH, MAX_SELECTION_LENGTH } from "@/lib/seo/writing/types";
import {
  acceptOptions,
  buildProposal,
  buildSelectionRequest,
  canRun,
  commandHelp,
  dismissLabel,
  looksLikeHtml,
  plainProposal,
  runButtonLabel,
  selectionChangedSince,
  selectionLengthLabel,
  splitParagraphs,
  truncateSafe,
} from "./selection-command-logic";

const SEL = { text: "Un passage choisi.", context: "Avant. Un passage choisi. Après." };

describe("truncateSafe", () => {
  it("ne touche pas un texte assez court", () => expect(truncateSafe("abc", 5)).toBe("abc"));
  it("coupe à la limite", () => expect(truncateSafe("abcdef", 3)).toBe("abc"));
  it("ne coupe pas une paire de substitution", () => {
    expect(truncateSafe("ab😀cd", 3)).toBe("ab");
    expect(truncateSafe("ab😀cd", 4)).toBe("ab😀");
  });
  it("limite nulle", () => expect(truncateSafe("abc", 0)).toBe(""));
});

describe("buildSelectionRequest", () => {
  it("construit une requête valide sans question pour une commande ordinaire", () => {
    const r = buildSelectionRequest({ command: "rephrase", selection: SEL, question: "ignorée", instruction: "  plus court  " });
    expect(r).toEqual({ ok: true, request: { command: "rephrase", selection: SEL.text, context: SEL.context, instruction: "plus court" } });
  });
  it("transmet la question pour « ask »", () => {
    const r = buildSelectionRequest({ command: "ask", selection: SEL, question: " Pourquoi ? " });
    expect(r.ok && r.request.question).toBe("Pourquoi ?");
  });
  it("refuse une question vide pour « ask »", () => {
    const r = buildSelectionRequest({ command: "ask", selection: SEL, question: "  " });
    expect(r).toEqual({ ok: false, field: "question", message: "Posez votre question." });
  });
  it("refuse l'absence de sélection", () => {
    expect(buildSelectionRequest({ command: "expand", selection: null })).toMatchObject({ ok: false, field: "selection" });
    expect(buildSelectionRequest({ command: "expand", selection: { text: "  ", context: "" } })).toMatchObject({ ok: false, field: "selection" });
  });
  it("tronque le contexte trop long sans erreur", () => {
    const r = buildSelectionRequest({ command: "summarize", selection: { text: "x", context: "c".repeat(MAX_CONTEXT_LENGTH + 500) } });
    expect(r.ok && r.request.context?.length).toBe(MAX_CONTEXT_LENGTH);
  });
  it("omet un contexte vide", () => {
    const r = buildSelectionRequest({ command: "continue", selection: { text: "x", context: "" } });
    expect(r.ok && r.request.context).toBeUndefined();
  });
  it("refuse (sans tronquer) une sélection, une question ou une consigne trop longues", () => {
    expect(buildSelectionRequest({ command: "expand", selection: { text: "x".repeat(MAX_SELECTION_LENGTH + 1), context: "" } })).toMatchObject({ ok: false, field: "selection" });
    expect(buildSelectionRequest({ command: "ask", selection: SEL, question: "q".repeat(MAX_QUESTION_LENGTH + 1) })).toMatchObject({ ok: false, field: "question" });
    expect(buildSelectionRequest({ command: "expand", selection: SEL, instruction: "i".repeat(1001) })).toMatchObject({ ok: false, field: "instruction" });
  });
});

describe("canRun", () => {
  it("exige une sélection", () => {
    expect(canRun(null, "rephrase", "")).toBe(false);
    expect(canRun({ text: " ", context: "" }, "rephrase", "")).toBe(false);
    expect(canRun(SEL, "rephrase", "")).toBe(true);
  });
  it("exige une question pour « ask »", () => {
    expect(canRun(SEL, "ask", "  ")).toBe(false);
    expect(canRun(SEL, "ask", "Pourquoi ?")).toBe(true);
  });
});

describe("textes", () => {
  it("libellés de lancement et aide", () => {
    expect(runButtonLabel("ask")).toBe("Poser la question");
    expect(runButtonLabel("continue")).toBe("Rédiger la suite");
    expect(commandHelp("rephrase")).toContain("Réécrit");
  });
  it("longueur de la sélection", () => {
    const norm = (s: string) => s.replace(/[  ]/g, " ");
    expect(selectionLengthLabel({ text: "a".repeat(128), context: "" })).toBe("Passage sélectionné : 128 caractères");
    expect(selectionLengthLabel({ text: "a", context: "" })).toBe("Passage sélectionné : 1 caractère");
    expect(norm(selectionLengthLabel({ text: "a".repeat(1234), context: "" }))).toBe("Passage sélectionné : 1 234 caractères");
  });
});

describe("splitParagraphs", () => {
  it("sépare sur les lignes vides et retire les vides", () => {
    expect(splitParagraphs("Un.\n\nDeux\nsuite.\r\n\r\n  \n\nTrois.")).toEqual(["Un.", "Deux\nsuite.", "Trois."]);
    expect(splitParagraphs("")).toEqual([]);
  });
});

describe("selectionChangedSince", () => {
  it("détecte un changement de texte ou une sélection perdue", () => {
    expect(selectionChangedSince(SEL, SEL)).toBe(false);
    expect(selectionChangedSince(SEL, { ...SEL, context: "autre" })).toBe(false);
    expect(selectionChangedSince(SEL, { text: "Autre", context: "" })).toBe(true);
    expect(selectionChangedSince(SEL, null)).toBe(true);
    expect(selectionChangedSince(null, SEL)).toBe(false);
  });
});

describe("acceptOptions", () => {
  it("une question ne propose que l'insertion", () => {
    expect(acceptOptions("ask").map((o) => o.how)).toEqual(["insert_after"]);
    expect(dismissLabel("ask")).toBe("Fermer");
  });
  it("les autres commandes proposent remplacer et insérer", () => {
    expect(acceptOptions("rephrase").map((o) => o.label)).toEqual(["Remplacer la sélection", "Insérer après"]);
    expect(dismissLabel("expand")).toBe("Refuser");
  });
});

describe("proposition issue du flux", () => {
  const STREAMED = "<p>Un texte <strong>reformulé</strong> avec soin.</p><p>Un second paragraphe.</p>";

  it("looksLikeHtml : balises de proposition seulement", () => {
    expect(looksLikeHtml(STREAMED)).toBe(true);
    expect(looksLikeHtml("Un texte simple avec 3 < 5 et 5 > 3.")).toBe(false);
    expect(looksLikeHtml("a <br> b")).toBe(true);
  });

  it("plainProposal : balises retirées, paragraphes séparés par une ligne vide, balise en cours masquée", () => {
    expect(plainProposal(STREAMED)).toBe("Un texte reformulé avec soin.\n\nUn second paragraphe.");
    expect(plainProposal("<p>Début <stro")).toBe("Début");
    expect(plainProposal("Texte brut\n\nDeux")).toBe("Texte brut\n\nDeux");
  });

  it("le HTML final nettoyé par le serveur est retenu pour l'insertion, l'aperçu reste du texte", () => {
    const proposal = buildProposal(STREAMED, "<p>Un texte <strong>reformulé</strong>.</p>");
    expect(proposal.html).toBe("<p>Un texte <strong>reformulé</strong>.</p>");
    expect(proposal.text).toBe("Un texte reformulé.");
    expect(proposal.text).not.toContain("<");
  });

  it("sans HTML final, une réponse à balises est ramenée à du texte (jamais insérée comme HTML brut)", () => {
    const proposal = buildProposal(STREAMED, null);
    expect(proposal.html).toBeNull();
    expect(proposal.text).toBe("Un texte reformulé avec soin.\n\nUn second paragraphe.");
  });

  it("réponse en texte brut : comportement inchangé", () => {
    expect(buildProposal("Une phrase.\n\nUne autre.", null)).toEqual({ text: "Une phrase.\n\nUne autre.", html: null });
    expect(buildProposal("Une phrase.", "")).toEqual({ text: "Une phrase.", html: null });
  });
});

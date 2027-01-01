import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { aiErrorFromHttp } from "@/lib/seo/ai/errors";
import type { CopiedPassage, RewriteProposal } from "@/lib/seo/originality/types";
import { makeReport } from "../fixtures";
import {
  candidateIndexes,
  classifyRewriteError,
  displayNumber,
  globalRewriteLabel,
  locateProposal,
  maxCostForRewrite,
  missingProposalsNotice,
  reviewCounts,
  reviewReducer,
  reviewSummary,
  rewriteConfirmLabel,
  rewriteCostText,
  rewriteQuoteText,
  toReviewItems,
  type ReviewItem,
} from "./rewrite-logic";

function passage(start: number): CopiedPassage {
  return { start, end: start + 10, wordCount: 8, sourceId: "s1", excerpt: "x" };
}

function proposal(over: Partial<RewriteProposal> & { passageIndex: number }): RewriteProposal {
  return { start: 0, end: 5, original: "abcde", rewritten: "XYZ", stillCopied: false, note: null, ...over };
}

function item(p: RewriteProposal, status: ReviewItem["status"] = "pending"): ReviewItem {
  return { proposal: p, status, failure: null };
}

describe("candidateIndexes", () => {
  it("« tous » : ordre d'affichage converti en indices bruts", () => {
    const report = makeReport(); // brut : [start 120, start 10]
    expect(candidateIndexes(report, "all")).toEqual([1, 0]);
  });

  it("limite aux 10 premiers passages affichés", () => {
    const passages = Array.from({ length: 13 }, (_, i) => passage((13 - i) * 20)); // brut décroissant
    const report = makeReport({ passages });
    const got = candidateIndexes(report, "all");
    expect(got).toHaveLength(10);
    expect(got[0]).toBe(12); // le plus petit start est le dernier du brut
    expect(got[9]).toBe(3);
  });

  it("un passage : son indice brut", () => {
    const report = makeReport();
    expect(candidateIndexes(report, report.passages[0])).toEqual([0]);
    expect(candidateIndexes(report, { ...report.passages[1] })).toEqual([1]);
    expect(candidateIndexes(report, passage(999))).toEqual([]);
  });

  it("numéro d'affichage", () => {
    const report = makeReport();
    expect(displayNumber(report, 1)).toBe(1);
    expect(displayNumber(report, 0)).toBe(2);
    expect(displayNumber(report, 7)).toBeNull();
  });
});

describe("libellés et devis", () => {
  it("libellé global", () => {
    expect(globalRewriteLabel(makeReport())).toBe("Réécrire tous les passages");
    expect(globalRewriteLabel(makeReport({ passages: Array.from({ length: 10 }, (_, i) => passage(i * 20)) }))).toBe("Réécrire tous les passages");
    expect(globalRewriteLabel(makeReport({ passages: Array.from({ length: 11 }, (_, i) => passage(i * 20)) }))).toBe("Réécrire les 10 premiers passages");
  });

  it("plafond de coût arrondi à 6 décimales", () => {
    expect(maxCostForRewrite({ passages: 3, estimatedCostUsd: 0.0123456789 })).toBe(0.012346);
    expect(maxCostForRewrite({ passages: 3, estimatedCostUsd: -1 })).toBe(0);
    expect(maxCostForRewrite({ passages: 3, estimatedCostUsd: Number.NaN })).toBe(0);
  });

  it("textes du devis", () => {
    const quote = { passages: 3, estimatedCostUsd: 0.02 };
    expect(rewriteQuoteText(quote)).toBe(
      "Réécriture de 3 passages par l'IA. Coût maximal estimé : 0,02 $. Claude propose, vous décidez : rien n'est modifié sans votre accord.",
    );
    expect(rewriteQuoteText({ passages: 1, estimatedCostUsd: 0.02 })).toContain("Réécriture de 1 passage par l'IA");
    expect(rewriteConfirmLabel(quote)).toBe("Lancer la réécriture (coût max. : 0,02 $)");
    expect(rewriteCostText(0.003)).toBe("Coût de la réécriture : 0,003 $");
  });
});

describe("classifyRewriteError", () => {
  it("402 et 503 : lien vers Paramètres › IA", () => {
    const cap = classifyRewriteError(new ApiError(402, "Plafond atteint."));
    expect(cap).toMatchObject({ kind: "cap_reached", settingsAnchor: "ia" });
    const absent = "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.";
    expect(classifyRewriteError(new ApiError(503, absent))).toMatchObject({ kind: "not_configured", settingsAnchor: "ia" });
  });

  it("503 sans message (intermédiaire) et crédit épuisé : ni réglage manquant, ni plafond", () => {
    expect(classifyRewriteError(new ApiError(503, "Erreur 503"))).toMatchObject({ kind: "other", title: "Réécriture impossible", settingsAnchor: null });
    expect(classifyRewriteError(new ApiError(402, aiErrorFromHttp(402).message))).toMatchObject({ kind: "other", title: "Crédit du service épuisé", settingsAnchor: null });
  });

  it("409 avec code", () => {
    const stale = Object.assign(new ApiError(409, "x"), { code: "run_stale" });
    const cost = Object.assign(new ApiError(409, "x"), { code: "cost_changed" });
    expect(classifyRewriteError(stale).kind).toBe("stale");
    expect(classifyRewriteError(cost, "quote").kind).toBe("cost_changed");
  });

  it("409 sans code : message, sinon selon l'étape", () => {
    expect(classifyRewriteError(new ApiError(409, "Le relevé est périmé."), "run").kind).toBe("stale");
    expect(classifyRewriteError(new ApiError(409, "Erreur 409"), "run").kind).toBe("cost_changed");
    expect(classifyRewriteError(new ApiError(409, "Erreur 409"), "quote").kind).toBe("stale");
  });

  it("autre erreur", () => {
    expect(classifyRewriteError(new Error("Boum"))).toMatchObject({ kind: "other", message: "Boum", settingsAnchor: null });
    expect(classifyRewriteError("?").kind).toBe("other");
  });
});

describe("révision", () => {
  const a = proposal({ passageIndex: 4, start: 20, end: 30, original: "0123456789" });
  const b = proposal({ passageIndex: 2, start: 5, end: 10, original: "abcde" });

  it("trie par position et compte", () => {
    const items = toReviewItems([a, b]);
    expect(items.map((i) => i.proposal.passageIndex)).toEqual([2, 4]);
    expect(reviewCounts(items)).toEqual({ accepted: 0, rejected: 0, pending: 2 });
    expect(reviewSummary(items)).toBe("0 acceptée, 0 refusée, 2 à examiner");
  });

  it("réducteur : accepter, refuser, ignorer une décision déjà prise", () => {
    let items = toReviewItems([a, b]);
    items = reviewReducer(items, { type: "accept", passageIndex: 2 });
    items = reviewReducer(items, { type: "reject", passageIndex: 4 });
    expect(reviewSummary(items)).toBe("1 acceptée, 1 refusée, 0 à examiner");
    expect(reviewReducer(items, { type: "reject", passageIndex: 2 })).toBe(items);
    expect(reviewReducer(items, { type: "accept", passageIndex: 99 })).toBe(items);
    const many = toReviewItems([a, b, proposal({ passageIndex: 9, start: 40, end: 45 })]);
    const two = reviewReducer(reviewReducer(many, { type: "accept", passageIndex: 2 }), { type: "accept", passageIndex: 4 });
    expect(reviewSummary(two)).toBe("2 acceptées, 0 refusée, 1 à examiner");
  });

  it("échec d'application : message conservé, statut inchangé", () => {
    const items = reviewReducer(toReviewItems([a]), { type: "fail", passageIndex: 4, message: "Raté" });
    expect(items[0]).toMatchObject({ status: "pending", failure: "Raté" });
    expect(reviewReducer(items, { type: "accept", passageIndex: 4 })[0].failure).toBeNull();
  });

  it("avis de propositions manquantes", () => {
    expect(missingProposalsNotice(3, 3)).toBeNull();
    expect(missingProposalsNotice(3, 2)).toBe("1 passage n'a pas reçu de proposition.");
    expect(missingProposalsNotice(5, 2)).toBe("3 passages n'ont pas reçu de proposition.");
  });
});

describe("locateProposal", () => {
  // texte : "abcde-0123456789-fin"
  const live = "abcde-0123456789-fin";
  const first = proposal({ passageIndex: 0, start: 0, end: 5, original: "abcde", rewritten: "ABCDEFGH" }); // +3
  const second = proposal({ passageIndex: 1, start: 6, end: 16, original: "0123456789", rewritten: "z" }); // -9

  it("sans proposition acceptée : offsets du relevé", () => {
    const items = toReviewItems([first, second]);
    expect(locateProposal(live, items, items[1])).toEqual({ start: 6, end: 16 });
  });

  it("décalage cumulé des propositions acceptées situées avant", () => {
    const items = toReviewItems([first, second]);
    items[0] = { ...items[0], status: "accepted" };
    const liveAfter = "ABCDEFGH-0123456789-fin";
    expect(locateProposal(liveAfter, items, items[1])).toEqual({ start: 9, end: 19 });
  });

  it("une proposition acceptée APRÈS ne décale pas", () => {
    const items = toReviewItems([first, second]);
    items[1] = { ...items[1], status: "accepted" };
    expect(locateProposal("abcde-z-fin", items, items[0])).toEqual({ start: 0, end: 5 });
  });

  it("texte modifié autour : null", () => {
    const items = toReviewItems([first, second]);
    expect(locateProposal("abcde-0123XX6789-fin", items, items[1])).toBeNull();
    expect(locateProposal("", items, items[0])).toBeNull();
  });

  it("chevauchement avec une proposition acceptée : null", () => {
    const overlap = proposal({ passageIndex: 2, start: 3, end: 8, original: "de-01" });
    const items = toReviewItems([first, overlap]);
    items[0] = { ...items[0], status: "accepted" };
    expect(locateProposal("ABCDEFGH-0123456789-fin", items, items[1])).toBeNull();
  });
});

describe("item helper", () => {
  it("item() produit un élément en attente", () => {
    expect(item(proposal({ passageIndex: 0 })).status).toBe("pending");
  });
});

import { describe, expect, it } from "vitest";
import type { RewriteProposal } from "@/lib/seo/originality/types";
import { initialRewriteFlow, rewriteFlowReducer, type RewriteFlowState } from "./rewrite-flow";
import type { RewriteErrorInfo } from "./rewrite-logic";

const quote = { passages: 2, estimatedCostUsd: 0.02 };
const proposals: RewriteProposal[] = [
  { passageIndex: 3, start: 20, end: 30, original: "o2", rewritten: "r2", stillCopied: true, note: null },
  { passageIndex: 1, start: 5, end: 9, original: "o1", rewritten: "r1", stillCopied: false, note: "ok" },
];
const err: RewriteErrorInfo = { kind: "other", title: "t", message: "m", settingsAnchor: null };

function reach(phase: "quoting" | "confirm" | "running" | "review"): RewriteFlowState {
  let s = rewriteFlowReducer(initialRewriteFlow, { type: "ask", indexes: [1, 3] });
  if (phase === "quoting") return s;
  s = rewriteFlowReducer(s, { type: "quoted", quote });
  if (phase === "confirm") return s;
  s = rewriteFlowReducer(s, { type: "confirm" });
  if (phase === "running") return s;
  return rewriteFlowReducer(s, { type: "done", result: { proposals, costUsd: 0.01 }, requestedCount: 2 });
}

describe("rewriteFlowReducer", () => {
  it("parcours nominal jusqu'à la révision, triée par position", () => {
    const s = reach("review");
    expect(s.phase).toBe("review");
    if (s.phase === "review") {
      expect(s.items.map((i) => i.proposal.passageIndex)).toEqual([1, 3]);
      expect(s.costUsd).toBe(0.01);
      expect(s.requestedCount).toBe(2);
    }
  });

  it("ask sans indice est ignoré", () => {
    expect(rewriteFlowReducer(initialRewriteFlow, { type: "ask", indexes: [] })).toBe(initialRewriteFlow);
  });

  it("actions hors étape ignorées (même objet)", () => {
    const idle = initialRewriteFlow;
    expect(rewriteFlowReducer(idle, { type: "quoted", quote })).toBe(idle);
    expect(rewriteFlowReducer(idle, { type: "confirm" })).toBe(idle);
    expect(rewriteFlowReducer(idle, { type: "cancel" })).toBe(idle);
    expect(rewriteFlowReducer(idle, { type: "accept", passageIndex: 1 })).toBe(idle);
    const quoting = reach("quoting");
    expect(rewriteFlowReducer(quoting, { type: "ask", indexes: [0] })).toBe(quoting);
    expect(rewriteFlowReducer(quoting, { type: "confirm" })).toBe(quoting);
    const running = reach("running");
    expect(rewriteFlowReducer(running, { type: "cancel" })).toBe(running);
    expect(rewriteFlowReducer(running, { type: "quoted", quote })).toBe(running);
    const review = reach("review");
    expect(rewriteFlowReducer(review, { type: "ask", indexes: [0] })).toBe(review);
    expect(rewriteFlowReducer(review, { type: "failed", error: err })).toBe(review);
  });

  it("conflit au lancement : retour au devis avec un avis, mêmes indices", () => {
    const s = rewriteFlowReducer(reach("running"), { type: "conflict", message: "Devis changé" });
    expect(s).toEqual({ phase: "quoting", indexes: [1, 3], notice: "Devis changé" });
    const again = rewriteFlowReducer(s, { type: "quoted", quote });
    expect(again).toMatchObject({ phase: "confirm", notice: "Devis changé" });
  });

  it("échec puis fermeture ; annulation", () => {
    const failed = rewriteFlowReducer(reach("quoting"), { type: "failed", error: err });
    expect(failed.phase).toBe("error");
    expect(rewriteFlowReducer(failed, { type: "close" })).toEqual(initialRewriteFlow);
    expect(rewriteFlowReducer(failed, { type: "ask", indexes: [2] }).phase).toBe("quoting");
    expect(rewriteFlowReducer(reach("confirm"), { type: "cancel" })).toEqual(initialRewriteFlow);
    expect(rewriteFlowReducer(reach("review"), { type: "close" })).toEqual(initialRewriteFlow);
  });

  it("accepter, refuser, échec d'application", () => {
    let s = reach("review");
    s = rewriteFlowReducer(s, { type: "applyFailed", passageIndex: 1, message: "Raté" });
    expect(s.phase === "review" && s.items[0].failure).toBe("Raté");
    s = rewriteFlowReducer(s, { type: "accept", passageIndex: 1 });
    s = rewriteFlowReducer(s, { type: "reject", passageIndex: 3 });
    expect(s.phase === "review" && s.items.map((i) => i.status)).toEqual(["accepted", "rejected"]);
    expect(rewriteFlowReducer(s, { type: "accept", passageIndex: 1 })).toBe(s);
  });
});

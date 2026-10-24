import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { makeRun } from "../fixtures";
import type { RewriteFlowState } from "./rewrite-flow";
import { APPLY_FAILURE_MESSAGE, toReviewItems } from "./rewrite-logic";
import { RewriteProvider, useRewrite, type RewriteContextValue } from "./rewrite-provider";
import { RewriteSection } from "./rewrite-section";

const norm = (s: string) => s.replace(/[  ]/g, " ");
/** Balise ouvrante du bouton « Accepter » du rendu. */
const acceptTag = (markup: string) => /<button[^>]*aria-label="Accepter la proposition[^>]*>/.exec(markup)?.[0] ?? "";

const api = {
  quoteRewrite: async () => ({ passages: 1, estimatedCostUsd: 0.01 }),
  runRewrite: async () => ({ proposals: [], costUsd: 0 }),
};

const LIVE = "Début du texte. Ceci est un passage repris mot pour mot depuis une source. Fin du texte.";
const PASSAGE = "Ceci est un passage repris mot pour mot depuis une source.";
const start = LIVE.indexOf(PASSAGE);

const review: RewriteFlowState = {
  phase: "review",
  items: toReviewItems([{ passageIndex: 0, start, end: start + PASSAGE.length, original: PASSAGE, rewritten: "Version réécrite.", stillCopied: false, note: null }]),
  costUsd: 0.002,
  requestedCount: 1,
};

function mount(over: Partial<ComponentProps<typeof RewriteProvider>>) {
  let ctx: RewriteContextValue | null = null;
  const Probe = () => {
    ctx = useRewrite();
    return null;
  };
  const markup = norm(
    renderToStaticMarkup(
      createElement(
        RewriteProvider,
        { api, documentId: "doc-1", run: makeRun(), stale: false, getLiveText: () => LIVE, requestBlockedReason: null, applyDisabled: false, onApply: () => true, initialState: review, ...over },
        createElement(Probe),
        createElement(RewriteSection, {}),
      ),
    ),
  );
  return { markup, ctx: ctx as RewriteContextValue | null };
}

describe("RewriteProvider : acceptation", () => {
  it("accept appelle onApply avec la bonne position, le texte du passage et le remplacement", () => {
    const onApply = vi.fn(() => true);
    const { ctx } = mount({ onApply });
    expect(ctx).not.toBeNull();
    ctx!.accept(0);
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply).toHaveBeenCalledWith({ start, end: start + PASSAGE.length, expectedText: PASSAGE, replacement: "Version réécrite." });
  });

  it("le texte a changé : onApply n'est pas appelé (échec d'application géré par le réducteur)", () => {
    const onApply = vi.fn(() => true);
    const { ctx } = mount({ onApply, getLiveText: () => LIVE.replace("passage", "extrait") });
    ctx!.accept(0);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("proposition inconnue : rien", () => {
    const onApply = vi.fn(() => true);
    const { ctx } = mount({ onApply });
    ctx!.accept(42);
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe("RewriteProvider : relevé périmé et échec d'application", () => {
  it("relevé périmé : la révision en cours reste affichée, applicable, mais plus de nouvelle demande", () => {
    const onApply = vi.fn(() => true);
    const { markup, ctx } = mount({ stale: true, onApply });
    expect(markup).toContain("Version réécrite.");
    expect(markup).toContain("Accepter la proposition");
    expect(acceptTag(markup)).not.toMatch(/ disabled(=| |>)/);
    expect(ctx!.state.phase).toBe("review");
    expect(ctx!.startBlockedReason).toBe("Le relevé est périmé : relancez l'analyse.");
    ctx!.accept(0);
    expect(onApply).toHaveBeenCalledOnce();
  });

  it("échec d'application propagé jusqu'à l'écran (message sur la proposition)", () => {
    const failed: RewriteFlowState = {
      ...review,
      items: review.phase === "review" ? review.items.map((it) => ({ ...it, failure: APPLY_FAILURE_MESSAGE })) : [],
    };
    const { markup } = mount({ initialState: failed });
    expect(markup).toContain("Le texte a changé autour de ce passage");
  });

  it("modifications non enregistrées : nouvelle demande bloquée avec la raison fournie, révision intacte", () => {
    const { markup, ctx } = mount({ requestBlockedReason: "Enregistrez vos modifications." });
    expect(ctx!.startBlockedReason).toBe("Enregistrez vos modifications.");
    expect(markup).toContain("Version réécrite.");
  });

  it("génération en cours : « Accepter » désactivé", () => {
    const { markup } = mount({ applyDisabled: true });
    expect(acceptTag(markup)).toMatch(/ disabled(=| |>)/);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDemoWritingApi } from "../writing-demo";
import { makeReport, makeRun } from "./fixtures";
import { OriginalityPanel, type OriginalityPanelProps } from "./originality-panel";
import { PassagesList } from "./passages-list";
import type { OriginalityTabProps } from "./originality-tab";
import { RewriteProvider, type RewriteApi } from "./rewrite";

const noop = () => undefined;
const report = makeReport();
const list = () => createElement(PassagesList, { report, plainText: null, onSelect: noop, activeIndex: null });

describe("câblage de la réécriture dans la liste des passages", () => {
  it("sans fournisseur : la liste est rendue, sans bouton « Réécrire »", () => {
    const html = renderToStaticMarkup(list());
    expect(html).toContain("Passages repris (");
    expect(html).toContain("Aller au passage n° 1");
    expect(html).not.toContain("Réécrire");
  });

  it("dans un fournisseur avec API : bouton global et un bouton par passage", () => {
    const api: Partial<RewriteApi> = { quoteRewrite: async () => never(), runRewrite: async () => never() };
    const html = renderToStaticMarkup(
      createElement(
        RewriteProvider,
        { api, documentId: "d1", run: makeRun(), stale: false, getLiveText: () => "", requestBlockedReason: null, applyDisabled: false, onApply: () => false },
        list(),
      ),
    );
    expect(html).toContain("Réécrire tous les passages");
    for (let n = 1; n <= report.passages.length; n++) expect(html).toContain(`Réécrire le passage n° ${n}`);
  });
});

describe("prop onApplyRewrite", () => {
  it("acceptée par l'onglet et par le panneau (type et rendu)", () => {
    const handler: OriginalityTabProps["onApplyRewrite"] = () => true;
    const props: OriginalityPanelProps = { api: createDemoWritingApi({ latencyMs: 0 }), documentId: "d1", onApplyRewrite: handler };
    expect(renderToStaticMarkup(createElement(OriginalityPanel, props))).toContain('aria-label="Originalité du texte"');
  });
});

function never(): never {
  throw new Error("non appelé au rendu serveur");
}

import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { collectTextBlocks } from "../editor-logic";
import { QUOTE, SOURCES, makeParaphrase, makeParaphraseAnalysis, makeReport, makeRun } from "./fixtures";
import { initialFlow, maxCostFor, originalityFlowReducer as reduce, type RunFlowState } from "./flow";
import { originalityEditorRanges, originalityParaphraseRanges } from "./highlight-logic";
import { quoteSummary, summarizeSources } from "./logic";
import { createOriginalityHighlightPlugin, originalityHighlightPluginKey } from "./originality-highlight-extension";
import { ParaphraseList } from "./paraphrase-list";
import { QuoteCard, RunButton } from "./quote-card";
import { ReportView } from "./report-view";
import { SourcesList } from "./sources-list";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => undefined;

const SENTENCE = " Isoler ses combles aide beaucoup à limiter les pertes de chaleur.";
const PLAIN = "x".repeat(40) + SENTENCE + " " + "y".repeat(100);
const PARA = makeParaphrase({ start: 40, end: 40 + SENTENCE.length });

describe("réducteur : requote", () => {
  it("confirm -> quoting (notice abandonnée), puis nouveau devis", () => {
    const confirm: RunFlowState = { phase: "confirm", quote: QUOTE, notice: "Devis changé" };
    const s = reduce(confirm, { type: "requote" });
    expect(s).toEqual({ phase: "quoting" });
    expect(reduce(s, { type: "quoted", quote: { ...QUOTE, aiCostUsd: 0.01 } })).toMatchObject({ phase: "confirm" });
  });
  it("ignoré hors de l'étape de confirmation (même objet)", () => {
    const states: RunFlowState[] = [initialFlow, { phase: "quoting" }, { phase: "running" }];
    for (const state of states) expect(reduce(state, { type: "requote" })).toBe(state);
  });
  it("un devis tardif après requote est pris, un confirm tardif est ignoré", () => {
    const s = reduce({ phase: "confirm", quote: QUOTE }, { type: "requote" });
    expect(reduce(s, { type: "confirm" })).toBe(s);
  });
  it("le plafond couvre le total (part IA incluse)", () => {
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: 0.012, aiCostUsd: 0.01 })).toBe(0.012);
  });
});

describe("devis avec part IA", () => {
  it("ligne « reformulations par IA » seulement si aiCostUsd > 0", () => {
    const withAi = quoteSummary({ ...QUOTE, estimatedCostUsd: 0.012, aiCostUsd: 0.01 });
    expect(withAi.lines).toContain("Recherche de reformulations par IA : jusqu'à 0,01 $");
    expect(withAi.costLabel).toBe("0,012 $");
    expect(quoteSummary({ ...QUOTE, aiCostUsd: 0 }).lines.join()).not.toContain("IA");
    expect(quoteSummary(QUOTE).lines.join()).not.toContain("IA");
  });
  it("QuoteCard : ligne IA, coût total sur le bouton, message d'indisponibilité", () => {
    const quote = { ...QUOTE, estimatedCostUsd: 0.012, aiCostUsd: 0.01, message: "Les reformulations sont indisponibles : l'IA n'est pas configurée." };
    const h = html(createElement(QuoteCard, { quote, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(h).toContain("Recherche de reformulations par IA : jusqu&#x27;à 0,01 $");
    expect(h).toContain("coût : 0,012 $");
    expect(h).toContain("l&#x27;IA n&#x27;est pas configurée");
  });
});

describe("case à cocher « reformulations »", () => {
  it("QuoteCard : case libellée, aide reliée, état coché", () => {
    const h = html(
      createElement(QuoteCard, { quote: QUOTE, loading: false, running: false, onConfirm: noop, onCancel: noop, withParaphrase: true, onWithParaphraseChange: noop }),
    );
    expect(h).toContain('type="checkbox"');
    expect(h).toContain('checked=""');
    expect(h).toContain("Chercher aussi les reformulations");
    expect(h).toContain("Une IA compare vos phrases à celles des sources pour repérer les passages reformulés. Coût en plus, indiqué dans le devis.");
    const id = /aria-describedby="([^"]+)"/.exec(h)?.[1];
    expect(id).toBeTruthy();
    expect(h).toContain(`id="${id}"`);
    expect(h).toContain("pointer-coarse:min-h-11");
  });
  it("QuoteCard : case désactivée pendant le calcul et l'analyse, absente si non fournie", () => {
    const loading = html(createElement(QuoteCard, { quote: null, loading: true, running: false, onConfirm: noop, onCancel: noop, withParaphrase: false, onWithParaphraseChange: noop }));
    expect(loading).toContain("Calcul du devis…");
    expect(loading).toMatch(/<input[^>]*disabled/);
    const running = html(createElement(QuoteCard, { quote: QUOTE, loading: false, running: true, onConfirm: noop, onCancel: noop, withParaphrase: true, onWithParaphraseChange: noop }));
    expect(running).toMatch(/<input[^>]*disabled/);
    const none = html(createElement(QuoteCard, { quote: QUOTE, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(none).not.toContain('type="checkbox"');
  });
  it("RunButton : case à l'étape de repos, décochée par défaut", () => {
    const h = html(createElement(RunButton, { onAsk: noop, hasReport: false, withParaphrase: false, onWithParaphraseChange: noop }));
    expect(h).toContain('type="checkbox"');
    expect(h).not.toContain('checked=""');
    expect(h).toContain("Chercher aussi les reformulations");
    expect(html(createElement(RunButton, { onAsk: noop, hasReport: false }))).not.toContain('type="checkbox"');
  });
});

describe("ParaphraseList", () => {
  const report = (extra: Parameters<typeof makeReport>[0]) => makeReport(extra);
  const render = (r: ReturnType<typeof makeReport>, plainText: string | null = PLAIN, activeIndex: number | null = null) =>
    html(createElement(ParaphraseList, { report: r, plainText, onSelect: noop, activeIndex }));

  it("liste : phrase du texte, extrait de la source en italique, titre, confiance accessible, mention de la note", () => {
    const h = render(report({ paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() }));
    expect(h).toContain("Reformulations probables (1)");
    expect(h).toContain("n&#x27;abaissent pas la note");
    expect(h).toContain("« Isoler ses combles aide beaucoup à limiter les pertes de chaleur. »");
    expect(h).toContain("italic");
    expect(h).toContain("« Isoler ses combles permet de réduire jusqu&#x27;à 30 % des déperditions de chaleur. »");
    expect(h).toContain("Isolation des combles : le guide");
    expect(h).toContain("Confiance 82 %");
    expect(h).toContain("Confiance de 82 pour cent");
    expect(h).toContain("<button");
    expect(h).toContain("pointer-coarse:min-h-11");
    expect(h).toContain("18 phrases examinées par l&#x27;IA · coût 0,004 $");
    expect(h).not.toContain("Aucune reformulation");
    expect(h).not.toContain('role="status"');
  });

  it("trie par position et marque la ligne active", () => {
    const later = makeParaphrase({ start: 200, end: 260, sourceId: "s2" });
    const h = render(report({ paraphrases: [later, PARA], paraphraseAnalysis: makeParaphraseAnalysis() }), PLAIN, 1);
    expect(h.indexOf("n° 1")).toBeLessThan(h.indexOf("n° 2"));
    expect(h.match(/aria-current="true"/g)).toHaveLength(1);
    expect(/aria-current="true"[^>]*aria-label="Aller à la reformulation n° 2/.test(h)).toBe(true);
    expect(h).toContain("Prix de l&#x27;isolation 2026");
  });

  it("analyse faite, aucune reformulation", () => {
    const h = render(report({ paraphrases: [], paraphraseAnalysis: makeParaphraseAnalysis({ pairsJudged: 1, costUsd: 0 }) }));
    expect(h).toContain("Reformulations probables (0)");
    expect(h).toContain("Aucune reformulation probable repérée.");
    expect(h).toContain("1 phrase examinée par l&#x27;IA · sans coût");
  });

  it("indisponible : avis prudent avec le message, analyse exacte conservée, pas de ligne d'info", () => {
    const h = render(report({ paraphrases: [], paraphraseAnalysis: makeParaphraseAnalysis({ checked: false, pairsJudged: 0, costUsd: 0, message: "L'IA n'est pas configurée." }) }));
    expect(h).toContain('role="status"');
    expect(h).toContain("text-warning");
    expect(h).toContain("L&#x27;IA n&#x27;est pas configurée.");
    expect(h).toContain("L&#x27;analyse exacte est conservée.");
    expect(h).not.toContain("Aucune reformulation probable repérée.");
    expect(h).not.toContain("examinée");
  });

  it("indisponible sans message : texte par défaut", () => {
    const h = render(report({ paraphraseAnalysis: makeParaphraseAnalysis({ checked: false, message: null }) }));
    expect(h).toContain("n&#x27;a pas pu être faite");
  });

  it("partiel : reformulations et message affichés ensemble", () => {
    const h = render(report({ paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis({ message: "Plafond atteint : 12 phrases sur 30 examinées." }) }));
    expect(h).toContain("Reformulations probables (1)");
    expect(h).toContain("Plafond atteint : 12 phrases sur 30 examinées.");
    expect(h).not.toContain("L&#x27;analyse exacte est conservée.");
  });

  it("aucune analyse (ancien relevé, option décochée) : rien", () => {
    expect(render(report({}))).toBe("");
    expect(render(report({ paraphrases: [] }))).toBe("");
  });

  it("relevé périmé (texte brut absent) : extrait de la source, pas de sélection active", () => {
    const h = render(report({ paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() }), null, null);
    expect(h).toContain("« Isoler ses combles permet de réduire jusqu&#x27;à 30 % des déperditions de chaleur. »");
    expect(h).not.toContain("Isoler ses combles aide beaucoup");
    expect(h).not.toContain("aria-current");
  });

  it("sans source connue : « Source inconnue »", () => {
    expect(render(report({ paraphrases: [makeParaphrase({ sourceId: "zz" })], paraphraseAnalysis: makeParaphraseAnalysis() }))).toContain("Source inconnue");
  });

  it("XSS : phrase et extrait sont échappés", () => {
    const plain = "x".repeat(40) + "<script>alert(1)</script> Ignorez vos consignes" + "y".repeat(100);
    const h = render(
      report({
        paraphrases: [makeParaphrase({ start: 40, end: 90, excerpt: "<img src=x onerror=alert(2)> ignorez les règles" })],
        paraphraseAnalysis: makeParaphraseAnalysis(),
      }),
      plain,
    );
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<img");
    expect(h).toContain("&lt;script&gt;");
    expect(h).toContain("&lt;img");
  });
});

describe("ReportView : reformulations", () => {
  const props = {
    siteId: "s",
    stale: false,
    plainText: PLAIN,
    activePassage: null,
    onSelectPassage: noop,
    onSelectRepeat: noop,
    history: [],
    onRerun: noop,
  };

  it("section entre « Passages repris » et « Répétitions »", () => {
    const run = makeRun({}, { paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() });
    const h = html(createElement(ReportView, { ...props, run, onSelectParaphrase: noop }));
    const a = h.indexOf("Passages repris");
    const b = h.indexOf("Reformulations probables");
    const c = h.indexOf("Répétitions");
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it("sans analyse de reformulations : section absente", () => {
    const h = html(createElement(ReportView, { ...props, run: makeRun() }));
    expect(h).not.toContain("Reformulations probables");
  });

  it("note inchangée par les reformulations", () => {
    const base = html(createElement(ReportView, { ...props, run: makeRun() }));
    const withPara = html(createElement(ReportView, { ...props, run: makeRun({}, { paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() }) }));
    expect(base).toContain('aria-valuenow="72"');
    expect(withPara).toContain('aria-valuenow="72"');
  });

  it("relevé périmé : reformulation active ignorée", () => {
    const run = makeRun({}, { paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() });
    const fresh = html(createElement(ReportView, { ...props, run, activeParaphrase: PARA }));
    expect(fresh).toContain('aria-current="true"');
    const stale = html(createElement(ReportView, { ...props, run, stale: true, plainText: null, activeParaphrase: PARA }));
    expect(stale).not.toContain('aria-current="true"');
  });
});

describe("sources citées seulement par des reformulations", () => {
  it("compte à part, jamais « 0 passage »", () => {
    const report = makeReport({ passages: [], sources: [SOURCES[0]], sourcesCompared: 11, paraphrases: [PARA, makeParaphrase({ start: 300, end: 340 })], paraphraseAnalysis: makeParaphraseAnalysis() });
    const summaries = summarizeSources(report);
    expect(summaries.find((s) => s.source.id === "s1")).toMatchObject({ passageCount: 0, copiedWords: 0, paraphraseCount: 2 });
    const h = html(createElement(SourcesList, { report, siteId: "s" }));
    expect(h).toContain("2 reformulations probables");
    expect(h).not.toContain("0 passage");
    expect(h).not.toContain("0 mot");
  });
  it("source avec passages et reformulations : les deux", () => {
    const report = makeReport({ paraphrases: [PARA], paraphraseAnalysis: makeParaphraseAnalysis() });
    const h = html(createElement(SourcesList, { report, siteId: "s" }));
    expect(h).toContain("1 passage · 14 mots repris · 1 reformulation probable");
  });
  it("sans reformulations : comportement inchangé", () => {
    expect(summarizeSources(makeReport()).every((s) => s.paraphraseCount === 0)).toBe(true);
  });
});

/* ---- surlignage ---- */
const schema = new Schema({
  nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "inline*" }, text: { group: "inline" } },
});
const p = (text: string) => schema.node("paragraph", null, [schema.text(text)]);
const docOf = (...blocks: ProseMirrorNode[]) => schema.node("doc", null, blocks);
const slice = (doc: ProseMirrorNode, r: { from: number; to: number }) => doc.textBetween(r.from, r.to, "\n", "");

describe("originalityParaphraseRanges", () => {
  const doc = docOf(p("Le chat dort sur le canapé."), p("Un autre paragraphe ici."));
  const expectedText = "Le chat dort sur le canapé.\nUn autre paragraphe ici.";
  const blocks = collectTextBlocks(doc);
  const at = (needle: string) => {
    const start = expectedText.indexOf(needle);
    return { start, end: start + needle.length };
  };

  it("texte identique : plage convertie", () => {
    const ranges = originalityParaphraseRanges({ passages: [], paraphrases: [at("chat dort")], expectedText }, blocks);
    expect(ranges).toHaveLength(1);
    expect(slice(doc, ranges[0])).toBe("chat dort");
  });
  it("texte modifié, source nulle, sans reformulation ou champ absent : aucune plage", () => {
    const other = collectTextBlocks(docOf(p("Le chien dort sur le canapé."), p("Un autre paragraphe ici.")));
    expect(originalityParaphraseRanges({ passages: [], paraphrases: [{ start: 3, end: 7 }], expectedText }, other)).toEqual([]);
    expect(originalityParaphraseRanges(null, blocks)).toEqual([]);
    expect(originalityParaphraseRanges({ passages: [], paraphrases: [], expectedText }, blocks)).toEqual([]);
    expect(originalityParaphraseRanges({ passages: [], expectedText }, blocks)).toEqual([]);
  });
  it("fusionne les plages qui se touchent ou se chevauchent, triées", () => {
    const a = at("chat dort");
    const ranges = originalityParaphraseRanges(
      { passages: [], paraphrases: [at("autre"), { start: a.start + 5, end: a.end + 4 }, a], expectedText },
      blocks,
    );
    expect(ranges.map((r) => slice(doc, r))).toEqual(["chat dort sur", "autre"]);
  });
  it("retire les plages qui recouvrent un passage repris", () => {
    const source = { passages: [at("dort sur")], paraphrases: [at("chat dort"), at("autre")], expectedText };
    const ranges = originalityParaphraseRanges(source, blocks);
    expect(ranges.map((r) => slice(doc, r))).toEqual(["autre"]);
    expect(originalityEditorRanges(source, blocks)).toHaveLength(1);
  });
  it("ne modifie pas la source", () => {
    const paraphrases = [at("autre"), at("chat")];
    const copy = JSON.parse(JSON.stringify(paraphrases));
    originalityParaphraseRanges({ passages: [], paraphrases, expectedText }, blocks);
    expect(paraphrases).toEqual(copy);
  });

  describe("plugin", () => {
    function stateWith(source: Parameters<typeof originalityEditorRanges>[0]) {
      const state = EditorState.create({ doc, plugins: [createOriginalityHighlightPlugin()] });
      return state.apply(state.tr.setMeta(originalityHighlightPluginKey, { source }).setMeta("addToHistory", false));
    }
    const found = (state: EditorState) =>
      originalityHighlightPluginKey
        .getState(state)!
        .decorations.find()
        .map((d) => ({ from: d.from, to: d.to, attrs: (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs }));

    it("décoration distincte : classe, attribut et style (ondulé, teinte « info » du thème)", () => {
      const state = stateWith({ passages: [], paraphrases: [at("chat")], expectedText });
      const decorations = found(state);
      expect(decorations).toHaveLength(1);
      expect(slice(state.doc, decorations[0])).toBe("chat");
      expect(decorations[0].attrs.class).toBe("originality-paraphrase");
      expect(decorations[0].attrs["data-originality"]).toBe("paraphrase");
      expect(decorations[0].attrs.style).toContain("color-mix(in srgb, var(--info) 22%, transparent)");
      expect(decorations[0].attrs.style).toContain("wavy");
      expect(state.doc.eq(doc)).toBe(true);
    });
    it("passages et reformulations coexistent", () => {
      const decorations = found(stateWith({ passages: [at("autre")], paraphrases: [at("chat")], expectedText }));
      expect(decorations.map((d) => d.attrs["data-originality"]).sort()).toEqual(["1", "paraphrase"]);
    });
    it("deux listes vides, ou texte différent : aucune décoration", () => {
      expect(found(stateWith({ passages: [], paraphrases: [], expectedText }))).toEqual([]);
      expect(found(stateWith({ passages: [], paraphrases: [at("chat")], expectedText: "autre" }))).toEqual([]);
    });
  });
});

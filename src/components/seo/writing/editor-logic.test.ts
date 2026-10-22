import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { analyzeContent } from "@/lib/seo/writing/scoring";
import { emptyBrief, htmlToText, type ContentBrief } from "@/lib/seo/writing/types";
import {
  alignBlocks,
  buildPlainIndex,
  clampText,
  collectTextBlocks,
  collectTextblocks,
  contextAround,
  htmlForInsertion,
  isAllowedLinkHref,
  locateText,
  parseLinkInput,
  plainRangeToPositions,
  textToHtml,
  textToInlineHtml,
  topicEditorRanges,
  wordCount,
  type HighlightSource,
  type TextBlock,
} from "./editor-logic";

/* Schéma minimal, proche de celui de l'éditeur (sans navigateur : ProseMirror fonctionne sous node). */
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 2 } } },
    bullet_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*" },
    text: { group: "inline" },
    hard_break: { group: "inline", inline: true },
    image: { group: "block", atom: true },
    code_block: { group: "block", content: "text*", code: true },
  },
  marks: { strong: {} },
});

type Inline = string | { b: string } | "BR";

function inline(parts: Inline[]): ProseMirrorNode[] {
  return parts.flatMap((p) => {
    if (p === "BR") return [schema.node("hard_break")];
    if (typeof p === "string") return p ? [schema.text(p)] : [];
    return [schema.text(p.b, [schema.marks.strong.create()])];
  });
}
const p = (...parts: Inline[]) => schema.node("paragraph", null, inline(parts));
const h = (level: number, text: string) => schema.node("heading", { level }, inline([text]));
const ul = (...items: Inline[][]) => schema.node("bullet_list", null, items.map((it) => schema.node("list_item", null, [schema.node("paragraph", null, inline(it))])));
const docOf = (...blocks: ProseMirrorNode[]) => schema.node("doc", null, blocks);

function indexOfDoc(doc: ProseMirrorNode) {
  return buildPlainIndex(collectTextBlocks(doc));
}

describe("textToHtml", () => {
  it("paragraphes séparés par une ligne vide, sauts simples en <br>", () => {
    expect(textToHtml("Un\nDeux\n\nTrois")).toBe("<p>Un<br>Deux</p><p>Trois</p>");
  });
  it("échappe &, <, > et les guillemets", () => {
    expect(textToHtml(`<b>"A" & 'B'</b>`)).toBe("<p>&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;</p>");
  });
  it("lignes de blancs, fins de ligne Windows et lignes vides multiples", () => {
    expect(textToHtml("A\r\n   \r\n\r\n\r\nB  ")).toBe("<p>A</p><p>B</p>");
  });
  it("texte vide ou blanc : chaîne vide", () => {
    expect(textToHtml("")).toBe("");
    expect(textToHtml(" \n\n ")).toBe("");
  });
  it("ne produit jamais de balise issue du texte", () => {
    expect(textToHtml("<script>alert(1)</script>")).not.toContain("<script");
  });
});

describe("textToInlineHtml", () => {
  it("un seul paragraphe : contenu sans balise p", () => {
    expect(textToInlineHtml("Bonjour <vous>\nsuite")).toBe("Bonjour &lt;vous&gt;<br>suite");
  });
  it("plusieurs paragraphes ou texte vide : null", () => {
    expect(textToInlineHtml("A\n\nB")).toBeNull();
    expect(textToInlineHtml("  ")).toBeNull();
  });
});

describe("liens", () => {
  it("accepte http(s) et les liens internes déjà présents dans les contenus", () => {
    expect(isAllowedLinkHref("https://exemple.fr/page")).toBe(true);
    expect(isAllowedLinkHref("http://exemple.fr")).toBe(true);
    expect(isAllowedLinkHref("/blog/article")).toBe(true);
    expect(isAllowedLinkHref("#ancre")).toBe(true);
  });
  it("refuse les autres protocoles et les adresses vides", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "mailto:a@b.fr", "ftp://x.fr", "//exemple.fr", "texte libre", "", null, undefined]) {
      expect(isAllowedLinkHref(bad)).toBe(false);
    }
  });
  it("parseLinkInput : http(s) seulement, message en français", () => {
    expect(parseLinkInput("  https://exemple.fr/a ")).toEqual({ ok: true, url: "https://exemple.fr/a" });
    expect(parseLinkInput("")).toEqual({ ok: false, error: "Saisissez l'adresse du lien." });
    const bad = parseLinkInput("javascript:alert(1)");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("http");
    expect(parseLinkInput("exemple.fr").ok).toBe(false);
  });
});

describe("collectTextBlocks et buildPlainIndex", () => {
  it("le texte brut reconstitué est identique à htmlToText du même contenu", () => {
    const doc = docOf(
      h(2, "Le  titre"),
      p("Premier ", { b: "paragraphe" }, " avec   espaces."),
      p(),
      ul(["Un élément"], ["Autre   élément ", { b: "gras" }]),
      p("Ligne A", "BR", "Ligne B"),
      p("  Entouré d'espaces  "),
    );
    const html =
      "<h2>Le  titre</h2><p>Premier <strong>paragraphe</strong> avec   espaces.</p><p></p>" +
      "<ul><li><p>Un élément</p></li><li><p>Autre   élément <strong>gras</strong></p></li></ul>" +
      "<p>Ligne A<br>Ligne B</p><p>  Entouré d'espaces  </p>";
    expect(indexOfDoc(doc).text).toBe(htmlToText(html));
  });

  it("les espaces insécables comptent comme des espaces", () => {
    const doc = docOf(p("Prix : 10 €"));
    expect(indexOfDoc(doc).text).toBe(htmlToText("<p>Prix&nbsp;: 10&nbsp;€</p>"));
  });

  it("document vide : texte vide", () => {
    expect(indexOfDoc(docOf(p())).text).toBe("");
    expect(buildPlainIndex([])).toEqual({ text: "", positions: [] });
  });

  it("un saut de ligne forcé coupe le bloc, le gras non", () => {
    const blocks = collectTextBlocks(docOf(p("a", { b: "b" }, "c", "BR", "d")));
    expect(blocks.map((b) => b.text)).toEqual(["abc", "d"]);
  });
});

/* Surlignage : les plages du moteur de notes, converties en positions du document. */

const img = () => schema.node("image");
const code = (text: string) => schema.node("code_block", null, text ? [schema.text(text)] : []);

const BRIEF: ContentBrief = {
  ...emptyBrief("chaudière"),
  keyword: "chaudière",
  topics: [
    { id: "choix", label: "Choix", terms: ["chaudière", "condensation"], urls: [], pageCount: 5 },
    { id: "aides", label: "Aides", terms: ["aide", "prime", "financement"], urls: [], pageCount: 3 },
  ],
};

function sourceOf(html: string): HighlightSource {
  const { details } = analyzeContent({ html, brief: BRIEF });
  return { ranges: details.highlights, blockTexts: details.blocks.map((b) => b.text), topicIds: details.topicIds };
}
function highlightedTexts(doc: ProseMirrorNode, source: HighlightSource): string[] {
  return topicEditorRanges(source, collectTextblocks(doc)).map((r) => doc.textBetween(r.from, r.to, "\n"));
}

describe("collectTextblocks", () => {
  it("liste tous les blocs de texte, y compris les blocs vides, avec le saut de ligne forcé", () => {
    const doc = docOf(h(2, "Titre"), p(), ul(["Un"], ["Deux"]), p("A", "BR", "B"), code("x = 1"));
    expect(collectTextblocks(doc).map((b) => b.text)).toEqual(["Titre", "", "Un", "Deux", "A\nB", "x = 1"]);
  });
  it("la position est celle du nœud : le caractère k du bloc est à pos + 1 + k", () => {
    const doc = docOf(p("Début"), p("Suite du texte"));
    const [, second] = collectTextblocks(doc);
    expect(doc.textBetween(second.pos + 1 + 6, second.pos + 1 + 8)).toBe("du");
  });
});

describe("alignBlocks", () => {
  const blocks = (...texts: string[]) => texts.map((text, i) => ({ pos: i * 10, text }));
  it("blocs identiques : positions dans l'ordre", () => {
    expect(alignBlocks(["a", "b", "c"], blocks("a", "b", "c"))).toEqual([0, 10, 20]);
  });
  it("espaces de fin de bloc dans l'éditeur (frappe en cours) : le bloc reste associé", () => {
    expect(alignBlocks(["Un mot"], blocks("Un mot  "))).toEqual([0]);
  });
  it("texte modifié depuis l'analyse : bloc non associé, les autres le restent", () => {
    const positions = alignBlocks(["a", "b", "c"], blocks("a", "b modifié", "c"));
    expect(positions[0]).toBe(0);
    expect(positions[1]).toBeUndefined();
    expect(positions[2]).toBe(20);
  });
  it("espaces multiples ou de début de bloc (positions décalées) : bloc non associé", () => {
    expect(alignBlocks(["Un texte"], blocks("Un   texte"))[0]).toBeUndefined();
    expect(alignBlocks(["Un texte"], blocks(" Un texte"))[0]).toBeUndefined();
  });
  it("image seule comptée par les notes mais pas par l'éditeur : passée", () => {
    const positions = alignBlocks(["a", "￼", "b"], blocks("a", "b"));
    expect(positions[0]).toBe(0);
    expect(positions[1]).toBeUndefined();
    expect(positions[2]).toBe(10);
  });
  it("listes vides ou plus courtes : aucune erreur", () => {
    expect(alignBlocks([], blocks("a"))).toEqual([]);
    expect(alignBlocks(["a", "b"], blocks("a"))).toEqual([0]);
  });
});

describe("topicEditorRanges avec le moteur de notes", () => {
  const html =
    "<h2>Choisir une chaudière</h2>" +
    "<p>La chaudière à condensation est économe. Une aide financière existe pour la prime.</p>" +
    "<ul><li><p>La prime couvre une partie du financement.</p></li><li><p>Chaudière à condensation recommandée.</p></li></ul>" +
    "<p>Texte neutre sans rapport.</p>";
  const doc = docOf(
    h(2, "Choisir une chaudière"),
    p("La chaudière à condensation est économe. Une aide financière existe pour la prime."),
    ul(["La prime couvre une partie du financement."], ["Chaudière à condensation recommandée."]),
    p("Texte neutre sans rapport."),
  );

  it("chaque phrase rattachée à un sujet est surlignée exactement, titres et listes compris", () => {
    const texts = highlightedTexts(doc, sourceOf(html));
    expect(texts).toContain("Choisir une chaudière");
    expect(texts).toContain("La chaudière à condensation est économe.");
    expect(texts).toContain("La prime couvre une partie du financement.");
    expect(texts).toContain("Chaudière à condensation recommandée.");
    expect(texts).not.toContain("Texte neutre sans rapport.");
  });

  it("deux sujets : deux couleurs différentes, selon le rang du sujet dans le brief", () => {
    const ranges = topicEditorRanges(sourceOf(html), collectTextblocks(doc));
    const byText = new Map(ranges.map((r) => [doc.textBetween(r.from, r.to), r.colorIndex]));
    expect(byText.get("La chaudière à condensation est économe.")).toBe(0);
    expect(byText.get("La prime couvre une partie du financement.")).toBe(1);
  });

  it("image seule, bloc vide, saut de ligne forcé et gras : les phrases restent bien placées", () => {
    const html2 =
      '<p>Intro neutre.</p><img src="/a.png" alt=""><p></p><p>Ligne A<br>La chaudière à condensation est économe.</p>' +
      "<p>La prime couvre le <strong>financement</strong> en partie.</p>";
    const doc2 = docOf(
      p("Intro neutre."),
      img(),
      p(),
      p("Ligne A", "BR", "La chaudière à condensation est économe."),
      p("La prime couvre le ", { b: "financement" }, " en partie."),
    );
    const texts = highlightedTexts(doc2, sourceOf(html2));
    // Une phrase est surlignée au bon endroit ou omise : jamais décalée.
    for (const t of texts) expect(["La chaudière à condensation est économe.", "La prime couvre le financement en partie.", "Ligne A\nLa chaudière à condensation est économe."]).toContain(t);
    expect(texts).toContain("La prime couvre le financement en partie.");
  });

  it("texte modifié depuis l'analyse : le bloc modifié n'est pas surligné, les autres le restent", () => {
    const source = sourceOf(html);
    const edited = docOf(
      h(2, "Choisir une chaudière"),
      p("La chaudière à condensation est économe. Une aide financière existe pour la prime. Et un ajout."),
      ul(["La prime couvre une partie du financement."], ["Chaudière à condensation recommandée."]),
      p("Texte neutre sans rapport."),
    );
    const texts = highlightedTexts(edited, source);
    expect(texts).not.toContain("La chaudière à condensation est économe.");
    expect(texts).toContain("Choisir une chaudière");
    expect(texts).toContain("La prime couvre une partie du financement.");
  });

  it("un espace tapé à la fin d'un bloc ne retire pas son surlignage", () => {
    const typing = docOf(
      h(2, "Choisir une chaudière"),
      p("La chaudière à condensation est économe. Une aide financière existe pour la prime. "),
      ul(["La prime couvre une partie du financement."], ["Chaudière à condensation recommandée."]),
      p("Texte neutre sans rapport."),
    );
    expect(highlightedTexts(typing, sourceOf(html))).toContain("La chaudière à condensation est économe.");
  });

  it("aucun sujet dans le brief ou document vide : aucune plage", () => {
    const none = analyzeContent({ html, brief: emptyBrief("chaudière") }).details;
    const source: HighlightSource = { ranges: none.highlights, blockTexts: none.blocks.map((b) => b.text), topicIds: none.topicIds };
    expect(topicEditorRanges(source, collectTextblocks(doc))).toEqual([]);
    expect(topicEditorRanges(sourceOf(""), collectTextblocks(docOf(p())))).toEqual([]);
  });

  it("les plages sont triées et ne se chevauchent pas", () => {
    const ranges = topicEditorRanges(sourceOf(html), collectTextblocks(doc));
    for (let i = 1; i < ranges.length; i += 1) expect(ranges[i].from).toBeGreaterThanOrEqual(ranges[i - 1].to);
  });
});

describe("plainRangeToPositions et locateText", () => {
  const index = buildPlainIndex([
    { pos: 1, text: "Alpha beta" },
    { pos: 20, text: "Gamma" },
  ]);
  it("convertit une plage dans un bloc", () => {
    expect(plainRangeToPositions(index, 6, 10)).toEqual({ from: 7, to: 11 });
  });
  it("la plage à cheval sur deux blocs va du premier caractère au dernier", () => {
    expect(plainRangeToPositions(index, 6, 16)).toEqual({ from: 7, to: 25 });
  });
  it("ne démarre ni ne finit sur un saut de ligne", () => {
    expect(plainRangeToPositions(index, 10, 11)).toBeNull();
    expect(plainRangeToPositions(index, 9, 12)).toEqual({ from: 10, to: 21 });
  });
  it("plage vide ou hors du texte : null", () => {
    expect(plainRangeToPositions(index, 3, 3)).toBeNull();
    expect(plainRangeToPositions(index, 8, 2)).toBeNull();
    expect(plainRangeToPositions(index, 100, 120)).toBeNull();
  });
  it("locateText : occurrence la plus proche, normalise les espaces, null si absent", () => {
    const idx = buildPlainIndex([{ pos: 0, text: "chat noir et chat blanc" }]);
    expect(locateText(idx, "chat", 15)).toEqual({ start: 13, end: 17 });
    expect(locateText(idx, "chat", 0)).toEqual({ start: 0, end: 4 });
    expect(locateText(idx, "chat   noir", 0)).toEqual({ start: 0, end: 9 });
    expect(locateText(idx, "chien", 0)).toBeNull();
    expect(locateText(idx, "   ", 0)).toBeNull();
  });
});

describe("contextAround", () => {
  const blocks: TextBlock[] = [
    { pos: 1, text: "Premier paragraphe." },
    { pos: 22, text: "Deuxième paragraphe, celui de la sélection." },
    { pos: 67, text: "Troisième paragraphe." },
    { pos: 90, text: "Quatrième paragraphe." },
  ];
  it("paragraphe touché, plus un voisin de chaque côté", () => {
    const ctx = contextAround(blocks, { from: 30, to: 40 }, 1000);
    expect(ctx).toBe("Premier paragraphe.\nDeuxième paragraphe, celui de la sélection.\nTroisième paragraphe.");
  });
  it("sélection sur plusieurs paragraphes", () => {
    const ctx = contextAround(blocks, { from: 30, to: 70 }, 1000);
    expect(ctx).toContain("Troisième paragraphe.");
    expect(ctx).toContain("Quatrième paragraphe.");
    expect(ctx).toContain("Premier paragraphe.");
  });
  it("borné à max caractères, fenêtre autour de la sélection", () => {
    const long = [{ pos: 0, text: `${"a".repeat(500)}CIBLE${"b".repeat(500)}` }];
    const ctx = contextAround(long, { from: 500, to: 505 }, 100);
    expect(ctx.length).toBe(100);
    expect(ctx).toContain("CIBLE");
  });
  it("aucun bloc, max nul ou sélection hors des blocs : chaîne vide", () => {
    expect(contextAround([], { from: 0, to: 1 }, 100)).toBe("");
    expect(contextAround(blocks, { from: 1, to: 2 }, 0)).toBe("");
    expect(contextAround(blocks, { from: 500, to: 510 }, 100)).toBe("");
  });
  it("sélection vide (curseur) dans un paragraphe", () => {
    expect(contextAround(blocks, { from: 100, to: 100 }, 1000)).toContain("Quatrième paragraphe.");
  });
});

describe("clampText et compteurs", () => {
  it("clampText borne sans couper une paire de substitution", () => {
    expect(clampText("abc", 5)).toBe("abc");
    expect(clampText("abcdef", 3)).toBe("abc");
    expect(clampText("a😀b", 2)).toBe("a");
  });
  it("wordCount compte les mots du HTML", () => {
    expect(wordCount("<h2>Titre simple</h2><p>Un <strong>texte</strong> de l'été.</p>")).toBe(6);
    expect(wordCount("")).toBe(0);
    expect(wordCount("<p></p>")).toBe(0);
  });
});

describe("htmlForInsertion", () => {
  it("HTML du serveur : inséré tel quel pour un ajout après un bloc", () => {
    expect(htmlForInsertion("x", "<p>Un <strong>mot</strong>.</p><p>Deux.</p>", false)).toBe("<p>Un <strong>mot</strong>.</p><p>Deux.</p>");
  });

  it("HTML réduit à un paragraphe : sans balise <p> pour remplacer une partie de phrase, tel quel sinon", () => {
    expect(htmlForInsertion("x", "<p>Un <strong>mot</strong>.</p>", true)).toBe("Un <strong>mot</strong>.");
    expect(htmlForInsertion("x", "<p>Un.</p><p>Deux.</p>", true)).toBe("<p>Un.</p><p>Deux.</p>");
    expect(htmlForInsertion("x", "<p>Un.</p>", false)).toBe("<p>Un.</p>");
  });

  it("sans HTML : le texte brut est échappé et mis en paragraphes (les balises ne sont jamais interprétées)", () => {
    expect(htmlForInsertion("Une <b>fausse</b> balise", undefined, true)).toBe("Une &lt;b&gt;fausse&lt;/b&gt; balise");
    expect(htmlForInsertion("Un.\n\nDeux.", undefined, false)).toBe("<p>Un.</p><p>Deux.</p>");
    expect(htmlForInsertion("Texte", "   ", false)).toBe("<p>Texte</p>");
  });
});

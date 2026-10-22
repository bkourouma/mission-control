import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { htmlToText } from "@/lib/seo/writing/types";
import {
  buildPlainIndex,
  clampText,
  collectTextBlocks,
  contextAround,
  highlightRanges,
  isAllowedLinkHref,
  isSafeCssColor,
  locateText,
  parseLinkInput,
  plainRangeToPositions,
  textToHtml,
  textToInlineHtml,
  wordCount,
  type HighlightInput,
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
/** Texte du document entre deux positions, tel que l'éditeur l'affiche. */
function slice(doc: ProseMirrorNode, from: number, to: number) {
  return doc.textBetween(from, to, "\n");
}
function expectHighlight(doc: ProseMirrorNode, input: HighlightInput, expectedText: string | null) {
  const ranges = highlightRanges(indexOfDoc(doc), [input]);
  if (expectedText === null) {
    expect(ranges).toEqual([]);
    return;
  }
  expect(ranges).toHaveLength(1);
  expect(slice(doc, ranges[0].from, ranges[0].to)).toBe(expectedText);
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
  it("isSafeCssColor accepte les couleurs et refuse l'injection", () => {
    expect(isSafeCssColor("rgba(86, 180, 233, 0.28)")).toBe(true);
    expect(isSafeCssColor("#56b4e9")).toBe(true);
    expect(isSafeCssColor("red; background:url(x)")).toBe(false);
    expect(isSafeCssColor("url(javascript:x)")).toBe(false);
    expect(isSafeCssColor("")).toBe(false);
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

describe("highlightRanges : décalages du texte brut → positions ProseMirror", () => {
  const doc = docOf(
    h(2, "Choisir une chaudière"),
    p("La chaudière à condensation est économe. Elle coûte plus cher à l'achat."),
    ul(["Entretien annuel obligatoire"], ["Aide MaPrimeRénov' possible"]),
    p("Été précoce : à vérifier avant l'hiver."),
  );
  const index = indexOfDoc(doc);
  const find = (phrase: string) => {
    const start = index.text.indexOf(phrase);
    expect(start).toBeGreaterThanOrEqual(0);
    return { start, end: start + phrase.length, text: phrase, color: "rgba(1, 2, 3, 0.3)" };
  };

  it.each([
    "Choisir une chaudière",
    "La chaudière à condensation est économe.",
    "Elle coûte plus cher à l'achat.",
    "Entretien annuel obligatoire",
    "Aide MaPrimeRénov' possible",
    "Été précoce : à vérifier avant l'hiver.",
  ])("phrase exacte : %s", (phrase) => {
    expectHighlight(doc, find(phrase), phrase);
  });

  it("garde la couleur fournie", () => {
    const [range] = highlightRanges(index, [find("Entretien annuel obligatoire")]);
    expect(range.color).toBe("rgba(1, 2, 3, 0.3)");
  });

  it("phrase dans un paragraphe qui contient du gras", () => {
    const withBold = docOf(p("Un ", { b: "mot important" }, " dans la phrase."));
    const text = "Un mot important dans la phrase.";
    expectHighlight(withBold, { start: 0, end: text.length, text, color: "#abc" }, text);
  });

  it("phrase après un saut de ligne forcé", () => {
    const d = docOf(p("Ligne A", "BR", "Ligne B suivante"));
    const text = "Ligne B suivante";
    const start = indexOfDoc(d).text.indexOf(text);
    expectHighlight(d, { start, end: start + text.length, text, color: "#abc" }, text);
  });

  it("phrase déplacée : retrouvée par son texte, occurrence la plus proche du décalage", () => {
    const d = docOf(p("Début. Cible unique. Fin."), p("Cible unique. Suite."));
    const idx = indexOfDoc(d);
    // décalage périmé : pointe vers le premier paragraphe alors que la phrase est répétée
    const second = idx.text.lastIndexOf("Cible unique.");
    const ranges = highlightRanges(idx, [{ start: second + 3, end: second + 3 + 13, text: "Cible unique.", color: "#abc" }]);
    expect(ranges).toHaveLength(1);
    expect(slice(d, ranges[0].from, ranges[0].to)).toBe("Cible unique.");
    expect(ranges[0].from).toBeGreaterThan(14); // c'est la seconde occurrence
    const early = highlightRanges(idx, [{ start: 0, end: 13, text: "Cible unique.", color: "#abc" }]);
    expect(early[0].from).toBeLessThan(ranges[0].from); // la première, plus proche de 0
  });

  it("phrase supprimée : ignorée", () => {
    expectHighlight(doc, { start: 5, end: 30, text: "Phrase qui n'existe plus", color: "#abc" }, null);
  });

  it("décalage hors du texte : retrouvée par son texte si elle existe encore", () => {
    const phrase = "Elle coûte plus cher à l'achat.";
    expectHighlight(doc, { start: 9000, end: 9000 + phrase.length, text: phrase, color: "#abc" }, phrase);
  });

  it("plages vides, inversées, négatives, non entières : ignorées", () => {
    for (const bad of [
      { start: 10, end: 10 },
      { start: 20, end: 10 },
      { start: -5, end: 4 },
      { start: 1.5, end: 8 },
      { start: Number.NaN, end: 8 },
    ]) {
      expect(highlightRanges(index, [{ ...bad, text: "Choisir", color: "#abc" }])).toEqual([]);
    }
  });

  it("texte vide ou couleur dangereuse : ignoré", () => {
    expect(highlightRanges(index, [{ start: 0, end: 5, text: "  ", color: "#abc" }])).toEqual([]);
    expect(highlightRanges(index, [{ ...find("Choisir"), color: "red; x:y" }])).toEqual([]);
  });

  it("phrase qui chevauche deux paragraphes : plage continue sur les deux", () => {
    const d = docOf(p("Fin du un."), p("Début du deux."));
    const i2 = indexOfDoc(d);
    const text = "un.\nDébut";
    const s = i2.text.indexOf(text);
    const [range] = highlightRanges(i2, [{ start: s, end: s + text.length, text, color: "#abc" }]);
    expect(slice(d, range.from, range.to)).toBe("un.\nDébut");
  });

  it("trie par position et écarte les chevauchements", () => {
    const a = find("Entretien annuel obligatoire");
    const b = find("Choisir une chaudière");
    const overlap = { ...find("annuel obligatoire"), color: "rgba(9, 9, 9, 0.5)" };
    const ranges = highlightRanges(index, [a, overlap, b]);
    expect(ranges.map((r) => slice(doc, r.from, r.to))).toEqual(["Choisir une chaudière", "Entretien annuel obligatoire"]);
  });

  it("espaces multiples dans le document : la position retombe sur les bons caractères", () => {
    const d = docOf(p("Un   texte    espacé  ici."));
    const idx = indexOfDoc(d);
    expect(idx.text).toBe("Un texte espacé ici.");
    const [range] = highlightRanges(idx, [{ start: 3, end: 8, text: "texte", color: "#abc" }]);
    expect(slice(d, range.from, range.to)).toBe("texte");
  });

  it("document vide : aucune plage", () => {
    expect(highlightRanges(indexOfDoc(docOf(p())), [{ start: 0, end: 3, text: "abc", color: "#abc" }])).toEqual([]);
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

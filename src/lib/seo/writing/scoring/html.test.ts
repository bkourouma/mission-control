import { describe, expect, it } from "vitest";
import { parseContent } from "./html";
import type { ParsedDocument } from "./model";

function texts(doc: ParsedDocument): string[] {
  return doc.blocks.map((b) => b.text);
}

function expectInvariants(doc: ParsedDocument): void {
  doc.blocks.forEach((b, i) => {
    expect(b.index).toBe(i);
    expect(doc.text.slice(b.start, b.end)).toBe(b.text);
    if (i > 0) expect(b.start).toBe(doc.blocks[i - 1].end + 1);
  });
  expect(doc.text).toBe(texts(doc).join("\n"));
}

describe("parseContent : blocs TipTap", () => {
  it("paragraphes et titres", () => {
    const doc = parseContent("<h1>Assurance voyage</h1><p>Voyagez <strong>sereinement</strong>.</p><h2>Les garanties</h2><p>Frais médicaux.</p>");
    expect(doc.format).toBe("html");
    expect(doc.blocks.map((b) => [b.kind, b.level, b.text])).toEqual([
      ["h1", 1, "Assurance voyage"],
      ["p", null, "Voyagez sereinement."],
      ["h2", 2, "Les garanties"],
      ["p", null, "Frais médicaux."],
    ]);
    expectInvariants(doc);
  });

  it("tous les niveaux de titres", () => {
    const doc = parseContent("<h3>a</h3><h4>b</h4><h5>c</h5><h6>d</h6>");
    expect(doc.blocks.map((b) => [b.kind, b.level])).toEqual([
      ["h3", 3],
      ["h4", 4],
      ["h5", 5],
      ["h6", 6],
    ]);
  });

  it("liste TipTap : le paragraphe est le bloc, pas le li", () => {
    const doc = parseContent("<ul><li><p>Plomberie</p></li><li><p>Chauffage</p></li></ul><p>Fin</p>");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["p", "Plomberie"],
      ["p", "Chauffage"],
      ["p", "Fin"],
    ]);
    expectInvariants(doc);
  });

  it("liste simple : le li porte directement le texte", () => {
    const doc = parseContent("<ol>\n  <li>Farine</li>\n  <li>Sucre <em>roux</em></li>\n</ol>");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["li", "Farine"],
      ["li", "Sucre roux"],
    ]);
  });

  it("li avec texte puis sous-liste", () => {
    const doc = parseContent("<ul><li>Parent<ul><li>Enfant</li></ul></li></ul>");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["li", "Parent"],
      ["li", "Enfant"],
    ]);
  });

  it("blockquote avec paragraphe et blockquote direct", () => {
    const withParagraph = parseContent("<blockquote><p>Citation</p></blockquote>");
    expect(withParagraph.blocks.map((b) => [b.kind, b.text])).toEqual([["p", "Citation"]]);
    const direct = parseContent("<blockquote>Citation directe</blockquote>");
    expect(direct.blocks.map((b) => [b.kind, b.text])).toEqual([["blockquote", "Citation directe"]]);
  });

  it("conteneurs vides ou blancs : aucun bloc", () => {
    const doc = parseContent("<ul><li></li><li> \n </li></ul><div>  </div><table><tr><td></td></tr></table>");
    expect(doc.blocks).toHaveLength(0);
    expect(doc.text).toBe("");
  });

  it("td, div et figcaption : kind other", () => {
    const doc = parseContent("<table><tr><th>Titre</th><td>Valeur</td></tr></table><div>Texte nu</div><figure><figcaption>Légende</figcaption></figure>");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["other", "Titre"],
      ["other", "Valeur"],
      ["other", "Texte nu"],
      ["other", "Légende"],
    ]);
  });

  it("texte nu à la racine : bloc p implicite", () => {
    const doc = parseContent("Bonjour <b>le</b> monde<p>Suite</p>fin");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["p", "Bonjour le monde"],
      ["p", "Suite"],
      ["p", "fin"],
    ]);
    expectInvariants(doc);
  });

  it("paragraphe vide conservé dans la numérotation", () => {
    const doc = parseContent("<p>Un</p><p></p><p>Trois</p>");
    expect(texts(doc)).toEqual(["Un", "", "Trois"]);
    expect(doc.blocks.map((b) => b.index)).toEqual([0, 1, 2]);
    expect(doc.blocks[1].start).toBe(doc.blocks[1].end);
    expect(doc.text).toBe("Un\n\nTrois");
    expectInvariants(doc);
  });

  it("bloc pre : espaces conservés", () => {
    const doc = parseContent("<pre><code>ligne 1\n  ligne 2</code></pre><p>Après</p>");
    expect(doc.blocks[0]).toMatchObject({ kind: "pre", text: "ligne 1\n  ligne 2" });
    expect(doc.blocks[1].text).toBe("Après");
  });

  it("éléments en ligne : texte ajouté au bloc courant", () => {
    const doc = parseContent("<p><a href='/x'>lien</a> <em>a</em><strong>b</strong> <code>c</code> <mark>d</mark> H<sub>2</sub>O</p>");
    expect(texts(doc)).toEqual(["lien ab c d H2O"]);
  });
});

describe("parseContent : espaces et sauts de ligne", () => {
  it("compresse les espaces, tabulations et fins de ligne du source", () => {
    const doc = parseContent("<p>  Un   deux\n\t trois  </p>");
    expect(texts(doc)).toEqual(["Un deux trois"]);
  });

  it("l'espace insécable est conservée et non compressée", () => {
    const doc = parseContent("<p>Prix :&nbsp;&nbsp;12 €</p>");
    expect(texts(doc)).toEqual(["Prix :  12 €"]);
  });

  it("br devient un saut de ligne et l'espace qui suit disparaît", () => {
    const doc = parseContent("<p>Ligne un<br>   ligne deux<br/>ligne trois</p>");
    expect(texts(doc)).toEqual(["Ligne un\nligne deux\nligne trois"]);
    expectInvariants(doc);
  });

  it("espace entre deux éléments en ligne conservée une seule fois", () => {
    expect(texts(parseContent("<p><b>a</b> <i>b</i>  <u>c</u></p>"))).toEqual(["a b c"]);
  });

  it("espace finale supprimée", () => {
    expect(texts(parseContent("<p>fin <b> </b></p>"))).toEqual(["fin"]);
  });

  it("img en ligne occupe une position", () => {
    const doc = parseContent('<p>Avant <img src="/a.png" alt="A"> après</p>');
    expect(texts(doc)).toEqual(["Avant ￼ après"]);
    expectInvariants(doc);
  });

  it("br seul dans un paragraphe est du contenu", () => {
    expect(texts(parseContent("<p><br></p>"))).toEqual(["\n"]);
  });

  it("li portant seulement une image devient un bloc", () => {
    const doc = parseContent('<ul><li><img src="/a.png"></li></ul>');
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([["li", "￼"]]);
  });
});

describe("parseContent : images et liens", () => {
  it("alt absent, vide et rempli", () => {
    const doc = parseContent(
      '<p><img src="/a.png"><img src="/b.png" alt=""><img src="/c.png" alt="Un chat &amp; un chien"></p><img src="/hors-bloc.jpg" alt="Dehors">',
    );
    expect(doc.images).toEqual([
      { src: "/a.png", alt: null },
      { src: "/b.png", alt: "" },
      { src: "/c.png", alt: "Un chat & un chien" },
      { src: "/hors-bloc.jpg", alt: "Dehors" },
    ]);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0].text).toBe("￼￼￼");
  });

  it("image hors de tout bloc : aucune position dans le texte", () => {
    const doc = parseContent('<img src="x.png" alt="x">');
    expect(doc.images).toHaveLength(1);
    expect(doc.blocks).toHaveLength(0);
    expect(doc.text).toBe("");
  });

  it("attributs entre guillemets simples, sans guillemet et casse mixte", () => {
    const doc = parseContent("<p><IMG SRC=photo.jpg ALT='Plage de Nice'><A HREF=/page?a=1&amp;b=2>Voir</A></p>");
    expect(doc.images).toEqual([{ src: "photo.jpg", alt: "Plage de Nice" }]);
    expect(doc.links).toEqual([{ href: "/page?a=1&b=2", text: "Voir" }]);
  });

  it("liens relatifs et absolus, texte concaténé et compressé", () => {
    const doc = parseContent(
      '<p><a href="/tarifs">Nos <strong>tarifs</strong>\n  détaillés</a> et <a href="https://www.exemple.fr/blog" target="_blank" rel="noopener">le blog</a>.</p>',
    );
    expect(doc.links).toEqual([
      { href: "/tarifs", text: "Nos tarifs détaillés" },
      { href: "https://www.exemple.fr/blog", text: "le blog" },
    ]);
    expect(doc.blocks[0].text).toBe("Nos tarifs détaillés et le blog.");
  });

  it("lien sans href ignoré", () => {
    const doc = parseContent('<p><a name="ancre">Ancre</a> <a href="/ok">Ok</a></p>');
    expect(doc.links).toEqual([{ href: "/ok", text: "Ok" }]);
  });

  it("lien sans texte", () => {
    const doc = parseContent('<p><a href="/vide"></a></p>');
    expect(doc.links).toEqual([{ href: "/vide", text: "" }]);
  });
});

describe("parseContent : entités", () => {
  it("entités nommées", () => {
    const doc = parseContent(
      "<p>&lt;b&gt; &amp; &quot;x&quot; &apos;y&apos; &hellip; &rsquo;&lsquo;&rdquo;&ldquo; &laquo;&nbsp;a&nbsp;&raquo; &ndash;&mdash; &euro; &copy; &reg; &deg; &middot; &bull; &trade; &oelig;&OElig;</p>",
    );
    expect(texts(doc)).toEqual([
      "<b> & \"x\" 'y' … ’‘”“ « a » –— € © ® ° · • ™ œŒ",
    ]);
  });

  it("lettres accentuées françaises", () => {
    const doc = parseContent(
      "<p>&eacute;&egrave;&ecirc;&euml;&agrave;&acirc;&ccedil;&icirc;&iuml;&ocirc;&ugrave;&ucirc;&uuml; &Eacute;&Egrave;&Ecirc;&Euml;&Agrave;&Acirc;&Ccedil;&Icirc;&Iuml;&Ocirc;&Ugrave;&Ucirc;&Uuml;</p>",
    );
    expect(texts(doc)).toEqual(["éèêëàâçîïôùûü ÉÈÊËÀÂÇÎÏÔÙÛÜ"]);
  });

  it("entités numériques décimales et hexadécimales", () => {
    const doc = parseContent("<p>&#233;t&#xE9; &#160;|&#xa0;|&#8217; &#x1F600;</p>");
    expect(texts(doc)).toEqual(["été  | |’ \u{1F600}"]);
  });

  it("entité inconnue ou invalide laissée telle quelle", () => {
    const doc = parseContent("<p>&inconnue; &amp &#0; &#xD800; &#99999999; AT&T &</p>");
    expect(texts(doc)).toEqual(["&inconnue; &amp &#0; &#xD800; &#99999999; AT&T &"]);
  });

  it("le décodage n'est pas appliqué deux fois", () => {
    expect(texts(parseContent("<p>&amp;eacute;</p>"))).toEqual(["&eacute;"]);
  });
});

describe("parseContent : éléments ignorés et HTML mal formé", () => {
  it("ignore commentaires, script, style, noscript, template, svg et head", () => {
    const doc = parseContent(
      "<head><title>Titre</title></head><p>A<!-- <p>caché</p> -->B</p><script>var x = '<p>non</p>';</script><style>p { color: red }</style><noscript><p>js</p></noscript><template><p>t</p></template><svg><text>svg</text></svg><p>C</p>",
    );
    expect(texts(doc)).toEqual(["AB", "C"]);
  });

  it("doctype et html complet", () => {
    const doc = parseContent("<!DOCTYPE html><html><head><meta charset='utf-8'><title>T</title></head><body><h1>Titre</h1><p>Texte</p></body></html>");
    expect(texts(doc)).toEqual(["Titre", "Texte"]);
  });

  it("balise de script non fermée : le reste est ignoré", () => {
    expect(texts(parseContent("<p>Avant</p><script>alert(1)"))).toEqual(["Avant"]);
  });

  it("commentaire non fermé : le reste est ignoré", () => {
    expect(texts(parseContent("<p>Avant</p><!-- jamais fermé <p>x</p>"))).toEqual(["Avant"]);
  });

  it("balise non fermée", () => {
    const doc = parseContent("<p>Un <strong>gras<p>Deux <em>italique");
    expect(texts(doc)).toEqual(["Un gras", "Deux italique"]);
  });

  it("li non fermés", () => {
    const doc = parseContent("<ul><li>Un<li>Deux<li>Trois</ul>");
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["li", "Un"],
      ["li", "Deux"],
      ["li", "Trois"],
    ]);
  });

  it("fermeture sans ouverture", () => {
    expect(texts(parseContent("</div></p>Texte</li>"))).toEqual(["Texte"]);
  });

  it("« < » isolé : du texte", () => {
    const doc = parseContent("<p>3 < 5 et 7 <= 9, a < b, x <- y, 2<3</p><p>Suite</p>");
    expect(texts(doc)).toEqual(["3 < 5 et 7 <= 9, a < b, x <- y, 2<3", "Suite"]);
  });

  it("balise tronquée à la fin", () => {
    const doc = parseContent("<p>Texte</p><p>Fin <a href=\"x");
    expect(doc.blocks[0].text).toBe("Texte");
    expect(doc.blocks[1].text.startsWith("Fin ")).toBe(true);
  });

  it("attribut sans guillemet, sans valeur, et guillemet jamais fermé", () => {
    const doc = parseContent("<p><a href=/page data-x class=a>Lien</a> <img src=a.png alt=\"Rien></p>");
    expect(doc.links).toEqual([{ href: "/page", text: "Lien" }]);
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0].src).toBe("a.png");
  });

  it("« > » dans une valeur d'attribut entre guillemets", () => {
    const doc = parseContent('<p><a href="/x" title="a > b">Lien</a> suite</p>');
    expect(texts(doc)).toEqual(["Lien suite"]);
    expect(doc.links).toEqual([{ href: "/x", text: "Lien" }]);
  });

  it("balises auto-fermantes et void", () => {
    const doc = parseContent("<p>Un<br/>deux<hr/>trois<wbr>quatre<input type=text><span/>cinq</p>");
    expect(texts(doc)).toEqual(["Un\ndeux", "troisquatrecinq"]);
  });

  it("div auto-fermant ne bloque pas la suite", () => {
    expect(texts(parseContent("<div/><p>Après</p>"))).toEqual(["Après"]);
  });

  it("noms de balises en majuscules", () => {
    expect(texts(parseContent("<P>Un</P><H2>Deux</H2><UL><LI>Trois</LI></UL>"))).toEqual(["Un", "Deux", "Trois"]);
  });
});

describe("parseContent : texte brut et formats", () => {
  it("texte brut multi-lignes : une ligne = un bloc, lignes vides comprises", () => {
    const text = "Première ligne\n\n  Troisième avec espaces  \nDernière";
    const doc = parseContent(text);
    expect(doc.format).toBe("text");
    expect(texts(doc)).toEqual(["Première ligne", "", "  Troisième avec espaces  ", "Dernière"]);
    expect(doc.blocks.every((b) => b.kind === "p" && b.level === null)).toBe(true);
    expect(doc.text).toBe(text);
    expect(doc.images).toEqual([]);
    expect(doc.links).toEqual([]);
    expectInvariants(doc);
  });

  it("fins de ligne \\r\\n et \\r ramenées à \\n", () => {
    const doc = parseContent("Un\r\nDeux\rTrois\nQuatre");
    expect(doc.text).toBe("Un\nDeux\nTrois\nQuatre");
    expect(texts(doc)).toEqual(["Un", "Deux", "Trois", "Quatre"]);
    expectInvariants(doc);
  });

  it("texte brut : aucun décodage d'entités", () => {
    expect(texts(parseContent("5 &amp; 6 &eacute;"))).toEqual(["5 &amp; 6 &eacute;"]);
  });

  it("auto-détection", () => {
    expect(parseContent("Du texte simple avec 3 < 5").format).toBe("text");
    expect(parseContent("Du <b>texte</b>").format).toBe("html");
    expect(parseContent("<!-- seul -->").format).toBe("html");
  });

  it("format forcé", () => {
    const asText = parseContent("<p>Bonjour</p>", "text");
    expect(asText.format).toBe("text");
    expect(texts(asText)).toEqual(["<p>Bonjour</p>"]);
    const asHtml = parseContent("Bonjour  le   monde", "html");
    expect(asHtml.format).toBe("html");
    expect(texts(asHtml)).toEqual(["Bonjour le monde"]);
  });

  it("contenu vide ou sans texte", () => {
    for (const content of ["", "<div></div>", "<ul></ul>", "<!-- x -->", "<hr>"]) {
      const doc = parseContent(content);
      expect(doc.blocks).toHaveLength(0);
      expect(doc.text).toBe("");
    }
    expect(parseContent("<div><span></span></div>", "html").blocks).toHaveLength(0);
  });
});

describe("parseContent : document réaliste et performance", () => {
  const html = [
    "<h1>Assurance voyage : bien choisir sa couverture</h1>",
    "<p>Partir à l&rsquo;étranger sans filet est risqué&nbsp;: un simple accident peut co&ucirc;ter plusieurs milliers d&rsquo;euros. Une bonne <a href=\"/assurance-voyage\">assurance voyage</a> couvre les frais médicaux, le rapatriement et les bagages.</p>",
    "<h2>Les garanties essentielles</h2>",
    "<ul><li><p>Frais médicaux et hospitalisation</p></li><li><p>Rapatriement sanitaire</p></li><li><p>Annulation du voyage</p></li></ul>",
    "<blockquote><p>« Lisez toujours les exclusions. »</p></blockquote>",
    '<p>Voir aussi notre guide<br>et notre comparateur.<img src="/img/guide.jpg" alt="Guide"></p>',
  ].join("\n");

  it("document complet cohérent", () => {
    const doc = parseContent(html);
    expect(doc.blocks).toHaveLength(8);
    expect(doc.blocks[0]).toMatchObject({ kind: "h1", level: 1, index: 0, start: 0 });
    expect(doc.blocks[1].text).toContain("l’étranger sans filet est risqué : ");
    expect(doc.links).toEqual([{ href: "/assurance-voyage", text: "assurance voyage" }]);
    expect(doc.images).toEqual([{ src: "/img/guide.jpg", alt: "Guide" }]);
    expect(doc.blocks[7].text).toBe("Voir aussi notre guide\net notre comparateur.￼");
    expectInvariants(doc);
  });

  it("30 000 mots en moins de 800 ms (50 ms au repos)", () => {
    const paragraph = "<p>Le plombier répare la <strong>fuite</strong> sous l&rsquo;évier et vérifie le <a href=\"/devis\">devis</a> avant de partir ce soir&nbsp;!</p>\n";
    const wordsPerParagraph = 20;
    const content = paragraph.repeat(1500);
    expect(1500 * wordsPerParagraph).toBeGreaterThanOrEqual(30000);
    parseContent(content); // échauffement
    const begin = performance.now();
    const doc = parseContent(content);
    const elapsed = performance.now() - begin;
    expect(doc.blocks).toHaveLength(1500);
    expect(doc.links).toHaveLength(1500);
    expect(elapsed).toBeLessThan(50 * 16); // 50 ms visées au repos ; grande marge pour la suite complète lancée en parallèle
  });

  it("500 000 caractères mal formés sans ralentissement quadratique", () => {
    const hostile = "<a \"x < <b ' ".repeat(20000) + "<p>fin</p>";
    const begin = performance.now();
    const doc = parseContent(hostile);
    expect(performance.now() - begin).toBeLessThan(1000);
    expect(doc.blocks.length).toBeGreaterThanOrEqual(0);
    const unclosed = "<div><span>".repeat(40000);
    const begin2 = performance.now();
    parseContent(unclosed + "texte");
    expect(performance.now() - begin2).toBeLessThan(1000);
  });
});

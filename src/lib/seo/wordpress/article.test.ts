import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPostPayload, htmlToPlainText, suggestExcerpt } from "./article";
import { WP_LIMITS, WordPressError } from "./types";

const base = { title: "Mon titre", keyword: "mot clé", contentHtml: "<p>Bonjour</p>", excerpt: "", categoryIds: [], tagIds: [] };

describe("htmlToPlainText", () => {
  it("retire les balises, décode les entités et compacte les espaces", () => {
    expect(htmlToPlainText("<h2>Titre</h2>\n<p>Un  &amp; deux&nbsp;!</p>")).toBe("Titre Un & deux !");
  });
  it("retire script et style avec leur contenu", () => {
    expect(htmlToPlainText("<p>a</p><script>alert(1)</script><style>p{}</style>b")).toBe("a b");
  });
  it("supporte une balise non fermée", () => {
    expect(htmlToPlainText("texte <script>alert(1)")).toBe("texte");
  });
  it("sépare deux paragraphes collés par une espace", () => {
    expect(htmlToPlainText("<p>a</p><p>b</p>")).toBe("a b");
  });
  it("sépare un titre et les éléments d'une liste", () => {
    expect(htmlToPlainText("<h2>Titre</h2><ul><li>un</li><li>deux</li></ul>")).toBe("Titre un deux");
  });
  it("traite le saut de ligne comme un séparateur", () => {
    expect(htmlToPlainText("a<br>b")).toBe("a b");
    expect(htmlToPlainText("a<br/>b")).toBe("a b");
  });
  it("ne crée pas d'espace pour les balises en ligne", () => {
    expect(htmlToPlainText("<p>mot<strong>s</strong> collé<em>s</em></p>")).toBe("mots collés");
  });
  it("ne traite pas comme un bloc une balise dont le nom commence seulement par une lettre de la liste", () => {
    expect(htmlToPlainText("a<picture>b</picture>")).toBe("ab");
  });
  it("le fichier source ne contient aucun octet de contrôle", () => {
    const source = readFileSync(join(__dirname, "article.ts"), "utf8");
    expect(source).not.toMatch(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/);
  });
});

describe("buildPostPayload", () => {
  it("construit un envoi normal", () => {
    const p = buildPostPayload({ ...base, excerpt: "  Un   extrait  ", categoryIds: [3], tagIds: [4, 5] });
    expect(p).toEqual({ title: "Mon titre", contentHtml: "<p>Bonjour</p>", excerpt: "Un extrait", categoryIds: [3], tagIds: [4, 5] });
  });
  it("retombe sur le mot-clé si le titre est vide", () => {
    expect(buildPostPayload({ ...base, title: "   " }).title).toBe("mot clé");
    expect(buildPostPayload({ ...base, title: "<b></b>" }).title).toBe("mot clé");
  });
  it("lève INVALID_DATA sans titre ni mot-clé", () => {
    expect(() => buildPostPayload({ ...base, title: " ", keyword: " " })).toThrow(WordPressError);
    try {
      buildPostPayload({ ...base, title: "", keyword: "" });
    } catch (e) {
      expect((e as WordPressError).code).toBe("INVALID_DATA");
    }
  });
  it("lève INVALID_DATA si le contenu nettoyé est vide", () => {
    for (const html of ["", "   ", "<script>alert(1)</script>", "<p></p>", "<iframe src='x'></iframe>"]) {
      expect(() => buildPostPayload({ ...base, contentHtml: html })).toThrow(WordPressError);
    }
  });
  it("nettoie le titre (balises, espaces) et le plafonne", () => {
    expect(buildPostPayload({ ...base, title: "<b>Un   <i>titre</i></b>" }).title).toBe("Un titre");
    expect(buildPostPayload({ ...base, title: "a".repeat(1000) }).title.length).toBe(WP_LIMITS.titleMax);
  });
  it("titre et extrait restent du texte : un chevron décodé d'une entité ne devient jamais une balise dans WordPress", () => {
    // WordPress affiche titre et extrait sans échappement (the_title, the_excerpt) pour un compte qui a unfiltered_html.
    const p = buildPostPayload({
      ...base,
      title: "&lt;script&gt;alert(1)&lt;/script&gt; Titre",
      excerpt: "Avant &lt;img src=x onerror=alert(1)&gt; après",
    });
    expect(p.title).not.toMatch(/[<>]/);
    expect(p.title).toBe("&lt;script&gt;alert(1)&lt;/script&gt; Titre");
    expect(p.excerpt).not.toMatch(/[<>]/);
    expect(p.excerpt).toBe("Avant &lt;img src=x onerror=alert(1)&gt; après");
    // L'esperluette d'un texte ordinaire est conservée telle quelle.
    expect(buildPostPayload({ ...base, title: "Achat &amp; vente", excerpt: "A &amp; B" })).toMatchObject({ title: "Achat & vente", excerpt: "A & B" });
  });
  it("plafonne l'extrait en texte brut", () => {
    const p = buildPostPayload({ ...base, excerpt: `<p>${"mot ".repeat(200)}</p>` });
    expect(p.excerpt.length).toBeLessThanOrEqual(WP_LIMITS.excerptMax);
    expect(p.excerpt).not.toContain("<");
  });
  it("neutralise script, onerror, javascript:, iframe, style", () => {
    const hostile =
      '<p onclick="x()">Texte</p><script>alert(1)</script><img src=x onerror=alert(1)>' +
      '<a href="javascript:alert(1)" onmouseover="y()">lien</a><iframe src="https://evil"></iframe><style>p{}</style>';
    const html = buildPostPayload({ ...base, contentHtml: hostile }).contentHtml;
    expect(html).not.toMatch(/<\s*(script|iframe|style|img)/i);
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).toContain("Texte");
  });
  it("refuse un HTML géant au lieu de le tronquer en silence", () => {
    const huge = "<p>" + "x".repeat(10) + "</p>";
    expect(() => buildPostPayload({ ...base, contentHtml: huge.repeat(80_000) })).toThrowError(/trop long/);
    try {
      buildPostPayload({ ...base, contentHtml: huge.repeat(80_000) });
    } catch (e) {
      expect(e).toMatchObject({ code: "INVALID_DATA" });
    }
    expect(WP_LIMITS.contentMaxChars).toBe(500_000);
  });
  it("filtre les identifiants : négatifs, zéro, NaN, décimaux, doublons, plafond", () => {
    const p = buildPostPayload({
      ...base,
      categoryIds: [1, 1, -2, 0, NaN, 2.5, Infinity, 3],
      tagIds: Array.from({ length: 100 }, (_, i) => i + 1),
    });
    expect(p.categoryIds).toEqual([1, 3]);
    expect(p.tagIds.length).toBe(WP_LIMITS.tagsMax);
    const many = buildPostPayload({ ...base, categoryIds: Array.from({ length: 50 }, (_, i) => i + 1) });
    expect(many.categoryIds.length).toBe(WP_LIMITS.categoriesMax);
  });
  it("ignore des identifiants non numériques", () => {
    const p = buildPostPayload({ ...base, categoryIds: ["3", null, 4] as unknown as number[] });
    expect(p.categoryIds).toEqual([4]);
  });
});

describe("suggestExcerpt", () => {
  it("prend le premier paragraphe en texte brut", () => {
    expect(suggestExcerpt("<h2>T</h2><p>Premier <strong>para</strong>.</p><p>Second</p>")).toBe("Premier para.");
  });
  it("coupe proprement au dernier mot avec une ellipse", () => {
    const text = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango";
    const out = suggestExcerpt(`<p>${text}</p>`, 50);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(text.startsWith(out.slice(0, -1))).toBe(true);
    expect(text.charAt(out.length - 1)).toBe(" ");
  });
  it("gère un mot unique très long et un contenu vide", () => {
    expect(suggestExcerpt(`<p>${"a".repeat(500)}</p>`, 20).length).toBeLessThanOrEqual(20);
    expect(suggestExcerpt("")).toBe("");
    expect(suggestExcerpt("<script>x</script>")).toBe("");
  });
  it("garde des espaces entre les blocs quand il n'y a pas de paragraphe", () => {
    expect(suggestExcerpt("<h2>Titre</h2><ul><li>un</li><li>deux</li></ul>")).toBe("Titre un deux");
  });
  it("retombe sur tout le texte sans paragraphe", () => {
    expect(suggestExcerpt("Juste du texte")).toBe("Juste du texte");
  });
});

describe("buildPostPayload : slug et données structurées", () => {
  const ld = '{"@context":"https://schema.org","@type":"Article","headline":"</script><b>x</b>"}';

  it("sans les nouveaux paramètres : résultat identique à l'ancien (aucune clé slug)", () => {
    const p = buildPostPayload(base);
    expect(p).toEqual({ title: "Mon titre", contentHtml: "<p>Bonjour</p>", excerpt: "", categoryIds: [], tagIds: [] });
    expect(Object.keys(p)).not.toContain("slug");
    expect(buildPostPayload({ ...base, slug: null, structuredData: null })).toEqual(p);
  });
  it("transmet un slug valide, ignore un slug invalide", () => {
    expect(buildPostPayload({ ...base, slug: " choisir-son-syndic " }).slug).toBe("choisir-son-syndic");
    for (const bad of ["Mauvais Slug", "a/b", "-x", "x--y", "é", "", "a".repeat(201)]) {
      expect(buildPostPayload({ ...base, slug: bad })).not.toHaveProperty("slug");
    }
  });
  it("ajoute le JSON-LD à la fin du contenu, re-sérialisé et sans « < » dans le JSON", () => {
    const p = buildPostPayload({ ...base, structuredData: ld });
    expect(p.contentHtml.startsWith('<p>Bonjour</p>\n<script type="application/ld+json">')).toBe(true);
    expect(p.contentHtml.endsWith("</script>")).toBe(true);
    expect(p.contentHtml.match(/<\/script>/g)).toHaveLength(1);
    const json = p.contentHtml.slice(p.contentHtml.indexOf(">", p.contentHtml.indexOf("<script")) + 1, -"</script>".length);
    expect(JSON.parse(json).headline).toBe("</script><b>x</b>");
  });
  it("ignore un JSON-LD invalide", () => {
    expect(buildPostPayload({ ...base, structuredData: "pas du json" }).contentHtml).toBe("<p>Bonjour</p>");
  });
  it("le texte du document ne peut pas injecter de script : seul le bloc JSON-LD est ajouté", () => {
    const p = buildPostPayload({ ...base, contentHtml: "<p>a</p><script>alert(1)</script>", structuredData: '{"@type":"Article"}' });
    expect(p.contentHtml).not.toContain("alert(1)");
    expect(p.contentHtml.match(/<script/g)).toHaveLength(1);
  });
  it("refuse un contenu trop long une fois le JSON-LD ajouté", () => {
    const html = `<p>${"a".repeat(WP_LIMITS.contentMaxChars - 20)}</p>`;
    expect(() => buildPostPayload({ ...base, contentHtml: html })).not.toThrow();
    expect(() => buildPostPayload({ ...base, contentHtml: html, structuredData: '{"@type":"Article","name":"un nom assez long pour dépasser"}' })).toThrow(WordPressError);
  });
});

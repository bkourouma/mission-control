import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { exportDocx, exportFileName, exportHtml } from "./export";

async function documentXml(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  return zip.file("word/document.xml")!.async("string");
}

describe("exportHtml", () => {
  it("produit un document complet avec charset, titre échappé et h1 de tête", () => {
    const out = exportHtml('Guide <b>"SEO"</b> & co', "<p>Bonjour</p>");
    expect(out).toContain('<meta charset="utf-8">');
    expect(out).toContain("<title>Guide &lt;b&gt;&quot;SEO&quot;&lt;/b&gt; &amp; co</title>");
    expect(out).toContain("<h1>Guide &lt;b&gt;&quot;SEO&quot;&lt;/b&gt; &amp; co</h1>");
    expect(out).toContain("<p>Bonjour</p>");
  });

  it("n'ajoute pas de h1 quand le contenu en a déjà un", () => {
    const out = exportHtml("Titre", "<h1>Mon titre</h1><p>x</p>");
    expect(out.match(/<h1/g)).toHaveLength(1);
  });

  it("supprime scripts, gestionnaires, javascript:, iframes, styles et images", () => {
    const dirty =
      '<p onclick="x()">Texte</p><script>alert(1)</script><style>p{}</style><iframe src="http://x.test"></iframe>' +
      '<img src="data:image/png;base64,AAAA" onerror="x()"><a href="javascript:alert(1)">piège</a><a href="data:text/html,x">autre</a>';
    const out = exportHtml("T", dirty);
    for (const bad of ["<script", "alert(1)", "onclick", "onerror", "<iframe", "<style>p{}", "<img", "javascript:", "data:"]) {
      expect(out).not.toContain(bad);
    }
    expect(out).toContain("<p>Texte</p>");
    expect(out).toContain("piège");
  });

  it("garde les liens http, https et mailto avec rel sûr, sans target", () => {
    const out = exportHtml("T", '<a href="https://exemple.com/a" target="_blank">a</a><a href="mailto:a@b.fr">m</a><a href="//evil.test">p</a>');
    expect(out).toContain('<a href="https://exemple.com/a" rel="noopener noreferrer">a</a>');
    expect(out).toContain('href="mailto:a@b.fr"');
    expect(out).not.toContain("target");
    expect(out).not.toContain("evil.test");
  });

  it("retire les balises hors liste blanche en gardant le texte", () => {
    const out = exportHtml("T", "<div><h5>Petit</h5><table><tr><td>cellule</td></tr></table></div>");
    expect(out).not.toMatch(/<(div|h5|table|td)/);
    expect(out).toContain("cellule");
  });
});

describe("exportDocx", () => {
  const html =
    "<h1>Un</h1><h2>Deux</h2><h3>Trois</h3><h4>Quatre</h4><p>Texte <strong>gras <em>et italique</em></strong> &amp; entités&nbsp;: é.</p>" +
    '<ul><li>Puce A<ul><li>Sous-puce</li></ul></li><li>Puce B</li></ul><ol><li>Un</li><li>Deux</li></ol>' +
    '<p>Ligne<br>suivante <a href="https://exemple.com">lien</a> <a href="javascript:alert(1)">piège</a></p>Texte nu';

  it("produit un ZIP valide avec titre, styles de titres et textes", async () => {
    const buf = await exportDocx("Mon <titre>", html);
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
    const xml = await documentXml(buf);
    for (const s of ["Title", "Heading1", "Heading2", "Heading3", "Heading4"]) expect(xml).toContain(`w:val="${s}"`);
    for (const t of ["Mon &lt;titre&gt;", "Puce A", "Sous-puce", "Puce B", "gras ", "et italique", "Ligne", "suivante", "Texte nu", "entités", "é."]) expect(xml).toContain(t);
    expect(xml).not.toContain("&amp;amp;");
  });

  it("gère gras, italique imbriqués, listes à deux niveaux et sauts de ligne", async () => {
    const xml = await documentXml(await exportDocx("T", html));
    expect(xml).toMatch(/<w:b\/>[\s\S]*?<w:i\/>|<w:i\/>[\s\S]*?<w:b\/>/);
    expect(xml).toContain('<w:ilvl w:val="1"/>');
    expect(xml).toContain("<w:numPr>");
    expect(xml).toContain("<w:br/>");
  });

  it("ne crée de lien cliquable que pour http, https et mailto", async () => {
    const zip = await JSZip.loadAsync(await exportDocx("T", html));
    const xml = await zip.file("word/document.xml")!.async("string");
    const rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    expect(xml.match(/<w:hyperlink/g)).toHaveLength(1);
    expect(rels).toContain("https://exemple.com");
    expect(rels).not.toContain("javascript");
    expect(xml).toContain("piège");
  });

  it("contenu vide : document valide avec le seul titre", async () => {
    const xml = await documentXml(await exportDocx("Seul", ""));
    expect(xml).toContain("Seul");
    expect(xml.match(/<w:p[ >]/g)).toHaveLength(1);
    const blank = await documentXml(await exportDocx("Seul", "  <p> </p><div></div> "));
    expect(blank.match(/<w:p[ >]/g)).toHaveLength(1);
  });

  it("ignore scripts et images", async () => {
    const xml = await documentXml(await exportDocx("T", '<script>evil()</script><img src="http://x.test/a.png"><p>ok</p>'));
    expect(xml).not.toContain("evil");
    expect(xml).toContain("ok");
    expect(xml).not.toContain("<w:drawing");
  });
});

describe("exportFileName", () => {
  it("construit un nom en minuscules, ascii et utf8", () => {
    expect(exportFileName("Guide Complet : l'Été à Paris ?", "docx")).toEqual({ ascii: "guide-complet-l-ete-a-paris.docx", utf8: "guide-complet-l-été-à-paris.docx" });
  });
  it("retire les caractères interdits et plafonne à 80 caractères", () => {
    const name = exportFileName('a/b\c*d?"e<f>g|h' + "x".repeat(200), "html");
    expect(name.ascii).not.toMatch(/[\/*?"<>|]/);
    expect(name.ascii.length).toBeLessThanOrEqual(85);
    expect(name.ascii.endsWith(".html")).toBe(true);
  });
  it("retombe sur « document » quand rien ne reste", () => {
    expect(exportFileName("???", "docx")).toEqual({ ascii: "document.docx", utf8: "document.docx" });
    expect(exportFileName("日本語", "docx").ascii).toBe("document.docx");
  });
});

describe("exportHtml avec informations de publication", () => {
  const publication = {
    seoTitle: "Titre SEO <b>& co</b>",
    metaDescription: 'Méta "description" <script>',
    slug: "choisir-son-syndic",
    authorName: "Awa <Kouassi>",
    authorBio: "Experte en copropriété.\nDix ans de métier.\n\nDeuxième paragraphe.",
    sources: [
      { titre: "Loi <1965>", url: "https://exemple.com/loi?a=1&b=2" },
      { titre: "", url: "https://exemple.com/sans-titre" },
      { titre: "Piège", url: "javascript:alert(1)" },
      { titre: "Piège 2", url: "data:text/html,x" },
      { titre: "Piège 3", url: "ftp://exemple.com/x" },
    ],
    structuredData: '{"@context":"https://schema.org","@type":"Article","headline":"</script><script>alert(1)</script>"}',
  };

  it("titre SEO dans <title>, méta, slug, JSON-LD sûr, auteur et sources", () => {
    const out = exportHtml("Mon titre", "<p>Corps</p>", publication);
    expect(out).toContain("<title>Titre SEO &lt;b&gt;&amp; co&lt;/b&gt;</title>");
    expect(out).toContain('<h1>Mon titre</h1>');
    expect(out).toContain('<meta name="description" content="Méta &quot;description&quot; &lt;script&gt;">');
    expect(out).toContain('<meta name="slug" content="choisir-son-syndic">');
    expect(out).toContain("<!-- Slug conseillé pour WordPress : choisir-son-syndic -->");
    const scripts: string[] = out.match(/<script[^>]*>[\s\S]*?<\/script>/g) ?? [];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(scripts[0]!.slice(35, -9)).not.toContain("<");
    expect(JSON.parse(scripts[0]!.slice(35, -9)).headline).toBe("</script><script>alert(1)</script>");
    // Après l'article : auteur puis sources.
    expect(out.indexOf("<p>Corps</p>")).toBeLessThan(out.indexOf('<aside class="auteur">'));
    expect(out.indexOf('<aside class="auteur">')).toBeLessThan(out.indexOf('<section class="sources">'));
    expect(out).toContain("<strong>Awa &lt;Kouassi&gt;</strong>");
    expect(out).toContain("<p>Experte en copropriété.<br>Dix ans de métier.</p>");
    expect(out).toContain("<p>Deuxième paragraphe.</p>");
    expect(out).toContain('<a href="https://exemple.com/loi?a=1&amp;b=2" rel="noopener noreferrer">Loi &lt;1965&gt;</a>');
    expect(out).toContain('>https://exemple.com/sans-titre</a>');
    for (const bad of ["javascript:", "data:", "ftp:", "Piège"]) expect(out).not.toContain(bad);
  });

  it("n'ajoute pas un JSON-LD invalide ni un slug invalide", () => {
    const out = exportHtml("T", "<p>x</p>", { structuredData: "pas du json", slug: "Slug Invalide/../x" });
    expect(out).not.toContain("<script");
    expect(out).not.toContain("slug");
  });

  it("sans publication ou avec des champs nuls : identique à l'export d'origine", () => {
    const plain = exportHtml("Titre", "<p>x</p>");
    expect(exportHtml("Titre", "<p>x</p>", {})).toBe(plain);
    expect(
      exportHtml("Titre", "<p>x</p>", { seoTitle: null, metaDescription: null, slug: null, authorName: null, authorBio: null, sources: [], structuredData: null }),
    ).toBe(plain);
    expect(plain).not.toContain("<script");
    expect(plain).not.toContain("auteur");
  });

  it("auteur sans biographie : le nom seul ; biographie sans nom : rien", () => {
    expect(exportHtml("T", "<p>x</p>", { authorName: "Awa" })).toContain("<strong>Awa</strong>");
    expect(exportHtml("T", "<p>x</p>", { authorBio: "Bio seule" })).not.toContain("Bio seule");
  });
});

describe("exportDocx avec informations de publication", () => {
  it("fiche de publication en tête (champs renseignés seulement), article, auteur et sources cliquables", async () => {
    const buf = await exportDocx("Mon titre", "<p>Corps de l'article</p>", {
      seoTitle: "Titre SEO",
      metaDescription: "",
      slug: "mon-slug",
      authorName: "Awa Kouassi",
      authorBio: "Experte.",
      sources: [{ titre: "Source A", url: "https://exemple.com/a" }, { titre: "Piège", url: "javascript:alert(1)" }],
      structuredData: '{"@type":"Article"}',
    });
    const xml = await documentXml(buf);
    const at = (text: string) => xml.indexOf(text);
    expect(at("Fiche de publication")).toBeGreaterThan(-1);
    expect(at("Fiche de publication")).toBeLessThan(at("Mon titre"));
    expect(at("Mon titre")).toBeLessThan(at("Corps de l")); 
    expect(at("Corps de l")).toBeLessThan(at("À propos de l"));
    expect(at("À propos de l")).toBeLessThan(at("Sources"));
    expect(xml).toContain("Titre SEO");
    expect(xml).toContain("mon-slug");
    expect(xml).not.toContain("Méta-description");
    expect(xml).toContain("Awa Kouassi");
    expect(xml).toContain("Source A");
    expect(xml).not.toContain("Piège");
    expect(xml).not.toContain("ld+json");
    const zip = await JSZip.loadAsync(buf);
    expect(await zip.file("word/_rels/document.xml.rels")!.async("string")).toContain("https://exemple.com/a");
  });

  it("sans publication ou avec des champs nuls : aucune fiche, aucun encadré", async () => {
    const withNulls = await documentXml(await exportDocx("T", "<p>x</p>", { seoTitle: null, slug: null, authorName: null, sources: null }));
    const without = await documentXml(await exportDocx("T", "<p>x</p>"));
    for (const xml of [withNulls, without]) {
      expect(xml).not.toContain("Fiche de publication");
      expect(xml).not.toContain("À propos");
      expect(xml).not.toContain("Sources");
    }
  });
});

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

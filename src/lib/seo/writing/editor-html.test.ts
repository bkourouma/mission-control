import { describe, expect, it } from "vitest";
import { sanitizeEditorHtml, stripCodeFences } from "./editor-html";

describe("sanitizeEditorHtml", () => {
  it("garde les balises de l'éditeur", () => {
    const html = "<h2>Titre</h2><p>Un <strong>mot</strong> et un <em>autre</em>.</p><ul><li>a</li></ul><ol><li>b</li></ol><h3>Sous</h3>";
    expect(sanitizeEditorHtml(html)).toBe(html);
  });

  it("retire scripts, styles, gestionnaires, images, iframes et liens dangereux", () => {
    const out = sanitizeEditorHtml(
      '<p onclick="x()">Texte<script>alert(1)</script><style>p{}</style><img src=x onerror=y><iframe src="//e.com"></iframe></p>' +
        '<a href="javascript:alert(1)">piège</a><a href="https://exemple.com/a" target="_blank" onclick="z()">lien</a><a href="//evil.com">relatif</a>',
    );
    expect(out).not.toMatch(/script|style|onclick|onerror|iframe|img|javascript:|evil\.com|target/);
    expect(out).toContain('<a href="https://exemple.com/a">lien</a>');
    expect(out).toContain("Texte");
    expect(out).toContain("piège");
  });

  it("ramène h1, h4 à h6, b, i et div vers les balises de l'éditeur", () => {
    expect(sanitizeEditorHtml("<h1>A</h1><h4>B</h4><div>C</div><b>D</b><i>E</i>")).toBe("<h2>A</h2><h3>B</h3><p>C</p><strong>D</strong><em>E</em>");
  });

  it("retire les clôtures de code et les paragraphes vides", () => {
    expect(sanitizeEditorHtml("```html\n<p>Bonjour</p><p> </p>\n```")).toBe("<p>Bonjour</p>");
    expect(stripCodeFences("```\n<p>x</p>")).toBe("<p>x</p>");
  });

  it("ferme les balises d'un texte interrompu", () => {
    expect(sanitizeEditorHtml("<h2>Titre</h2><p>Début <strong>de phr")).toBe("<h2>Titre</h2><p>Début <strong>de phr</strong></p>");
  });

  it("une chaîne vide donne une chaîne vide", () => {
    expect(sanitizeEditorHtml("")).toBe("");
  });
});

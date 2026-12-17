import { describe, expect, it } from "vitest";
import { editorHtmlToMarkdown, markdownToEditorHtml } from "./markdown";

describe("markdownToEditorHtml", () => {
  it("titres, paragraphes, listes, gras, italique, liens", () => {
    const html = markdownToEditorHtml("# Titre\n\nUn **gras** et un *italique* avec [lien](https://exemple.ci/a).\n\n- un\n- deux\n\n1. a\n2. b\n\n### Sous");
    expect(html).toContain("<h2>Titre</h2>");
    expect(html).toContain("<strong>gras</strong>");
    expect(html).toContain("<em>italique</em>");
    expect(html).toContain('<a href="https://exemple.ci/a">lien</a>');
    expect(html).toMatch(/<ul>\s*<li>un<\/li>\s*<li>deux<\/li>\s*<\/ul>/);
    expect(html).toMatch(/<ol>\s*<li>a<\/li>/);
    expect(html).toContain("<h3>Sous</h3>");
  });
  it("neutralise scripts, gestionnaires, javascript: et images", () => {
    const html = markdownToEditorHtml('<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)> <b onclick="a()">gras</b>\n\n![img](http://x/y.png)');
    expect(html).not.toMatch(/<script|onerror|onclick|javascript:|<img/i);
    expect(html).toContain("<strong>gras</strong>");
  });
});

describe("editorHtmlToMarkdown", () => {
  it("restitue titres, listes imbriquées, liens et mise en forme", () => {
    const md = editorHtmlToMarkdown(
      '<h2>Titre &amp; co</h2><p>Un <strong>gras</strong> et <em>italique</em> <a href="https://e.ci/a">lien</a>.</p><ul><li>un</li><li>deux<ul><li>sous</li></ul></li></ul><ol><li><p>a</p></li><li>b</li></ol><h3>Fin</h3>',
    );
    expect(md).toBe(
      "## Titre & co\n\nUn **gras** et *italique* [lien](https://e.ci/a).\n\n- un\n- deux\n  - sous\n\n1. a\n2. b\n\n### Fin\n",
    );
  });
  it("aller-retour stable sur le jeu de balises de l'éditeur", () => {
    const html = markdownToEditorHtml("## A\n\nTexte **fort** [l](https://e.ci).\n\n- x\n- y\n");
    const md = editorHtmlToMarkdown(html);
    expect(markdownToEditorHtml(md)).toBe(html);
  });
  it("ignore tout HTML dangereux", () => {
    expect(editorHtmlToMarkdown("<script>x()</script><p onclick=\"y()\">ok</p>")).toBe("ok\n");
  });
  it("vide", () => {
    expect(editorHtmlToMarkdown("")).toBe("\n");
  });
});

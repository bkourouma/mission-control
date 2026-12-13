import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownView } from "./markdown-view";

const rendu = (texte: string, props: { className?: string; enFlux?: boolean } = {}) => renderToStaticMarkup(createElement(MarkdownView, { texte, ...props }));

describe("MarkdownView : balises", () => {
  it("paragraphes, titres, emphases", () => {
    const h = rendu("# T1\n\n### T3\n\na **g** *i* ~~b~~ `c`");
    expect(h).toContain("<h1");
    expect(h).toContain("<h3");
    expect(h).toContain("<strong");
    expect(h).toContain("<em>");
    expect(h).toContain("<del>");
    expect(h).toContain("<code");
    expect(h).toContain("<p");
  });
  it("listes, citation, séparateur", () => {
    const h = rendu("- a\n- b\n\n3. x\n4. y\n\n> cite\n\n---");
    expect(h).toContain("<ul");
    expect(h).toContain("<ol");
    expect(h).toContain('start="3"');
    expect(h).toContain("<li");
    expect(h).toContain("<blockquote");
    expect(h).toContain("<hr");
  });
  it("bloc de code avec défilement horizontal", () => {
    const h = rendu("```ts\nconst a = '<b>';\n```");
    expect(h).toContain("<pre");
    expect(h).toContain("overflow-x-auto");
    expect(h).toContain("<code>const a = &#x27;&lt;b&gt;&#x27;;</code>");
  });
  it("tableau dans un conteneur à défilement, cellules alignées", () => {
    const h = rendu("| a | b |\n|:-:|--:|\n| 1 | 2 |");
    expect(h).toContain('<div class="mt-2 overflow-x-auto');
    expect(h).toContain("<table");
    expect(h).toContain("<th");
    expect(h).toContain("<td");
    expect(h).toContain("text-center");
    expect(h).toContain("text-right");
  });
  it("texte tronqué : bloc de code ouvert et gras non fermé", () => {
    expect(rendu("```js\nlet a")).toContain("<pre");
    const h = rendu("a **gras");
    expect(h).not.toContain("<strong");
    expect(h).toContain("**gras");
  });
  it("texte vide : conteneur vide", () => {
    expect(rendu("")).toMatch(/^<div[^>]*><\/div>$/);
  });
  it("enFlux ajoute data-flux, className est transmis", () => {
    expect(rendu("a", { enFlux: true })).toContain('data-flux="true"');
    expect(rendu("a")).not.toContain("data-flux");
    expect(rendu("a", { className: "ma-classe" })).toContain("ma-classe");
  });
});

describe("MarkdownView : sûreté", () => {
  it("échappe <script> et le HTML brut", () => {
    const h = rendu("<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<a href=\"javascript:alert(1)\">x</a>");
    expect(h).toContain("&lt;script&gt;");
    expect(h).not.toContain("<script");
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<a ");
  });
  it("un lien javascript: ne produit aucun href", () => {
    for (const s of ["[x](javascript:alert(1))", "[x](JaVaScRiPt:alert(1))", "[x](java\nscript:alert(1))", "[x](data:text/html,a)", "[x](//evil.fr)", "[x](/a)"]) {
      const h = rendu(s);
      expect(h, s).not.toContain("href");
      expect(h, s).not.toContain("<a");
    }
  });
  it("tous les liens ouvrent un nouvel onglet en toute sécurité", () => {
    const h = rendu("[a](https://x.fr) <https://y.fr> et https://z.fr/p_q, [b](http://w.fr)");
    const liens = h.match(/<a [^>]*>/g) ?? [];
    expect(liens).toHaveLength(4);
    for (const a of liens) {
      expect(a).toContain('target="_blank"');
      expect(a).toContain('rel="noopener noreferrer"');
      expect(a).toMatch(/href="https?:\/\//);
    }
  });
  it("affiche le domaine réel quand le texte du lien imite une autre adresse", () => {
    const h = rendu("[https://banque.fr](https://evil.example/x)");
    expect(h).toContain("(evil.example)");
    expect(h).toContain('title="https://evil.example/x"');
    expect(rendu("[www.banque.fr](https://evil.example/x)")).toContain("(evil.example)");
  });
  it("pas de domaine ajouté quand le texte et le href concordent ou que le texte est ordinaire", () => {
    expect(rendu("[https://exemple.fr/a](https://exemple.fr/b)")).not.toContain("(exemple.fr)");
    expect(rendu("[www.exemple.fr](https://exemple.fr/b)")).not.toContain("(exemple.fr)");
    expect(rendu("[mon site](https://exemple.fr)")).not.toContain("(exemple.fr)");
    expect(rendu("[mon site](https://exemple.fr)")).toContain('title="https://exemple.fr"');
  });
  it("aucune image", () => {
    const h = rendu("![alt](https://x.fr/i.png) ![a](javascript:x)");
    expect(h).not.toContain("<img");
    expect(h).toContain("alt");
  });
  it("le source n'utilise jamais l'injection de HTML brut", () => {
    const source = readFileSync(new URL("./markdown-view.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("dangerouslySetInnerHTML");
    const logique = readFileSync(new URL("./markdown-logic.ts", import.meta.url), "utf8");
    expect(logique).not.toContain("dangerouslySetInnerHTML");
  });
});

import { describe, expect, it } from "vitest";
import { parserInline, parserMarkdown, urlSure, type BlocMarkdown, type InlineMarkdown } from "./markdown-logic";

const t = (texte: string): InlineMarkdown => ({ type: "texte", texte });

describe("urlSure", () => {
  it("accepte http et https, insensible à la casse", () => {
    expect(urlSure("https://exemple.com/a?b=1")).toBe("https://exemple.com/a?b=1");
    expect(urlSure("http://exemple.com")).toBe("http://exemple.com");
    expect(urlSure("HTTPS://Exemple.com")).toBe("HTTPS://Exemple.com");
    expect(urlSure("  https://exemple.com \n")).toBe("https://exemple.com");
  });
  it("refuse espaces et caractères de contrôle internes", () => {
    for (const u of ["https://exe mple.com", "https://exemple.com/a b", "https://exemple.com/\u0000a", "https://exemple.com/a\nb", "http://a.fr/\u200bx"]) {
      expect(urlSure(u), u).toBeNull();
    }
  });
  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    " \u0000javascript:alert(1)",
    "&#106;avascript:alert(1)",
    "&#x6A;avascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.com",
    "/chemin/relatif",
    "../relatif",
    "exemple.com",
    "mailto:a@b.com",
    "file:///etc/passwd",
    "ftp://exemple.com",
    "http://",
    "https:",
    "",
  ])("refuse %j", (u) => {
    expect(urlSure(u)).toBeNull();
  });
  it("refuse les valeurs qui ne sont pas du texte", () => {
    expect(urlSure(undefined as unknown as string)).toBeNull();
    expect(urlSure(null as unknown as string)).toBeNull();
  });
});

describe("parserInline : cas nominaux", () => {
  it("texte simple", () => expect(parserInline("bonjour")).toEqual([t("bonjour")]));
  it("vide", () => expect(parserInline("")).toEqual([]));
  it("gras avec ** et __", () => {
    expect(parserInline("a **b** c")).toEqual([t("a "), { type: "gras", enfants: [t("b")] }, t(" c")]);
    expect(parserInline("__b__")).toEqual([{ type: "gras", enfants: [t("b")] }]);
  });
  it("italique avec * et _", () => {
    expect(parserInline("*b*")).toEqual([{ type: "italique", enfants: [t("b")] }]);
    expect(parserInline("a _b_ c")).toEqual([t("a "), { type: "italique", enfants: [t("b")] }, t(" c")]);
  });
  it("gras + italique", () => {
    expect(parserInline("***x***")).toEqual([{ type: "gras", enfants: [{ type: "italique", enfants: [t("x")] }] }]);
  });
  it("barré", () => expect(parserInline("~~x~~")).toEqual([{ type: "barre", enfants: [t("x")] }]));
  it("code en ligne : contenu littéral", () => {
    expect(parserInline("`**a** <b>`")).toEqual([{ type: "code", texte: "**a** <b>" }]);
    expect(parserInline("`` a`b ``")).toEqual([{ type: "code", texte: "a`b" }]);
  });
  it("lien", () => {
    expect(parserInline("[ici](https://x.fr/a)")).toEqual([{ type: "lien", href: "https://x.fr/a", enfants: [t("ici")] }]);
    expect(parserInline('[ici](https://x.fr "titre")')).toEqual([{ type: "lien", href: "https://x.fr", enfants: [t("ici")] }]);
    expect(parserInline("[w](https://fr.wikipedia.org/wiki/A_(b))")).toEqual([{ type: "lien", href: "https://fr.wikipedia.org/wiki/A_(b)", enfants: [t("w")] }]);
  });
  it("liens automatiques", () => {
    expect(parserInline("<https://x.fr>")).toEqual([{ type: "lien", href: "https://x.fr", enfants: [t("https://x.fr")] }]);
    expect(parserInline("voir https://x.fr/a_b, puis")).toEqual([
      t("voir "),
      { type: "lien", href: "https://x.fr/a_b", enfants: [t("https://x.fr/a_b")] },
      t(", puis"),
    ]);
    expect(parserInline("(https://x.fr)")).toEqual([t("("), { type: "lien", href: "https://x.fr", enfants: [t("https://x.fr")] }, t(")")]);
  });
  it("échappements", () => {
    expect(parserInline("\\*pas italique\\*")).toEqual([t("*pas italique*")]);
    expect(parserInline("a\\b")).toEqual([t("a\\b")]);
  });
  it("image : seulement le texte alt", () => {
    expect(parserInline("![un chat](https://x.fr/c.png)")).toEqual([t("un chat")]);
    expect(JSON.stringify(parserInline("![a](javascript:x)"))).not.toContain("lien");
  });
  it("sauts de ligne : souple = espace, forcé = saut", () => {
    expect(parserInline("a\nb")).toEqual([t("a b")]);
    expect(parserInline("a  \nb")).toEqual([t("a"), { type: "saut" }, t("b")]);
    expect(parserInline("a\\\nb")).toEqual([t("a"), { type: "saut" }, t("b")]);
  });
  it("imbrication : gras contenant italique et code", () => {
    expect(parserInline("**a *b* `c`**")).toEqual([
      { type: "gras", enfants: [t("a "), { type: "italique", enfants: [t("b")] }, t(" "), { type: "code", texte: "c" }] },
    ]);
    expect(parserInline("**gras *it***")).toEqual([{ type: "gras", enfants: [t("gras "), { type: "italique", enfants: [t("it")] }] }]);
    expect(parserInline("[**a**](https://x.fr)")).toEqual([{ type: "lien", href: "https://x.fr", enfants: [{ type: "gras", enfants: [t("a")] }] }]);
  });
  it("pas d'italique au milieu d'un mot (snake_case) ni pour une multiplication", () => {
    expect(parserInline("mon_nom_de_variable")).toEqual([t("mon_nom_de_variable")]);
    expect(parserInline("2 * 3 * 4")).toEqual([t("2 * 3 * 4")]);
  });
});

describe("parserInline : texte tronqué", () => {
  it("gras non fermé reste littéral", () => expect(parserInline("a **gras")).toEqual([t("a **gras")]));
  it("italique non fermé", () => expect(parserInline("*it")).toEqual([t("*it")]));
  it("code non fermé", () => expect(parserInline("`code")).toEqual([t("`code")]));
  it("lien non fermé", () => {
    expect(parserInline("[lien](http://x")).toEqual([t("[lien](http://x")]);
    expect(parserInline("[lien](")).toEqual([t("[lien](")]);
    expect(parserInline("[lien")).toEqual([t("[lien")]);
    expect(parserInline("[lien]")).toEqual([t("[lien]")]);
  });
  it("autolien non fermé et barré non fermé", () => {
    expect(parserInline("<https://x.fr")).toEqual([t("<https://x.fr")]);
    expect(parserInline("~~x")).toEqual([t("~~x")]);
  });
  it("marqueurs seuls", () => {
    for (const s of ["*", "**", "***", "_", "`", "~~", "[", "![", "<", "\\", "!"]) expect(parserInline(s)).toEqual([t(s)]);
  });
});

describe("parserInline : sûreté", () => {
  const liens = (noeuds: InlineMarkdown[]): InlineMarkdown[] => noeuds.filter((n) => n.type === "lien");
  it.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](java\nscript:alert(1))",
    "[x](&#106;avascript:alert(1))",
    "[x](data:text/html;base64,AAAA)",
    "[x](vbscript:a)",
    "[x](//evil.com)",
    "[x](/relatif)",
    "[x](mailto:a@b.fr)",
  ])("aucun lien pour %j", (s) => {
    const r = parserInline(s);
    expect(liens(r)).toEqual([]);
    expect(r[0]).toEqual(t("x"));
  });
  it("l'URL non sûre reste visible mais non cliquable", () => {
    expect(parserInline("[x](javascript:alert(1))")).toEqual([t("x"), t(" (javascript:alert(1))")]);
  });
  it("le HTML brut reste du texte", () => {
    expect(parserInline("<script>alert(1)</script>")).toEqual([t("<script>alert(1)</script>")]);
    expect(parserInline('<img src=x onerror="alert(1)">')).toEqual([t('<img src=x onerror="alert(1)">')]);
    expect(parserInline('<a href="javascript:alert(1)">x</a>')).toEqual([t('<a href="javascript:alert(1)">x</a>')]);
  });
});

describe("parserMarkdown : blocs", () => {
  it("vide", () => expect(parserMarkdown("")).toEqual([]));
  it("paragraphes séparés par une ligne vide, lignes contiguës jointes", () => {
    expect(parserMarkdown("a\nb\n\nc")).toEqual([
      { type: "paragraphe", inline: [t("a b")] },
      { type: "paragraphe", inline: [t("c")] },
    ]);
  });
  it("titres de 1 à 6", () => {
    for (let n = 1; n <= 6; n++) expect(parserMarkdown(`${"#".repeat(n)} Titre`)).toEqual([{ type: "titre", niveau: n, inline: [t("Titre")] }]);
  });
  it("titre : espace obligatoire, 7 dièses = paragraphe, # fermant retiré", () => {
    expect(parserMarkdown("#nonTitre")[0].type).toBe("paragraphe");
    expect(parserMarkdown("####### x")[0].type).toBe("paragraphe");
    expect(parserMarkdown("# ")[0]?.type ?? "paragraphe").toBe("paragraphe");
    expect(parserMarkdown("## Titre ##")).toEqual([{ type: "titre", niveau: 2, inline: [t("Titre")] }]);
  });
  it("bloc de code fermé, avec langage", () => {
    expect(parserMarkdown("```ts\nconst a = 1;\n\nb\n```\napres")).toEqual([
      { type: "code", langage: "ts", contenu: "const a = 1;\n\nb", ouvert: false },
      { type: "paragraphe", inline: [t("apres")] },
    ]);
    expect(parserMarkdown("~~~\nx\n~~~")).toEqual([{ type: "code", langage: "", contenu: "x", ouvert: false }]);
  });
  it("le code n'est pas interprété", () => {
    expect(parserMarkdown("```\n# pas titre\n- pas liste\n**x**\n```")).toEqual([
      { type: "code", langage: "", contenu: "# pas titre\n- pas liste\n**x**", ouvert: false },
    ]);
  });
  it("clôture plus courte ou d'un autre type n'ferme pas", () => {
    expect(parserMarkdown("````\na\n```\nb\n````")).toEqual([{ type: "code", langage: "", contenu: "a\n```\nb", ouvert: false }]);
    expect(parserMarkdown("```\na\n~~~")).toEqual([{ type: "code", langage: "", contenu: "a\n~~~", ouvert: true }]);
  });
  it("bloc de code non fermé (texte tronqué)", () => {
    expect(parserMarkdown("avant\n```js\nlet a")).toEqual([
      { type: "paragraphe", inline: [t("avant")] },
      { type: "code", langage: "js", contenu: "let a", ouvert: true },
    ]);
    expect(parserMarkdown("```")).toEqual([{ type: "code", langage: "", contenu: "", ouvert: true }]);
  });
  it("liste à puces avec les trois marqueurs", () => {
    for (const m of ["-", "*", "+"]) {
      expect(parserMarkdown(`${m} a\n${m} b`)).toEqual([
        { type: "liste", ordonnee: false, debut: 1, elements: [{ blocs: [{ type: "paragraphe", inline: [t("a")] }] }, { blocs: [{ type: "paragraphe", inline: [t("b")] }] }] },
      ]);
    }
  });
  it("liste numérotée avec début", () => {
    const r = parserMarkdown("3. a\n4) b");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: "liste", ordonnee: true, debut: 3 });
    expect((r[0] as Extract<BlocMarkdown, { type: "liste" }>).elements).toHaveLength(2);
  });
  it("liste interrompant un paragraphe", () => {
    const r = parserMarkdown("Voici :\n- a\n- b");
    expect(r.map((b) => b.type)).toEqual(["paragraphe", "liste"]);
  });
  it("listes imbriquées", () => {
    const r = parserMarkdown("- a\n  - a1\n  - a2\n- b\n\n1. x\n   - y");
    const l = r[0] as Extract<BlocMarkdown, { type: "liste" }>;
    expect(l.elements).toHaveLength(2);
    expect(l.elements[0].blocs.map((b) => b.type)).toEqual(["paragraphe", "liste"]);
    const interne = l.elements[0].blocs[1] as Extract<BlocMarkdown, { type: "liste" }>;
    expect(interne.elements).toHaveLength(2);
    const o = r[1] as Extract<BlocMarkdown, { type: "liste" }>;
    expect(o.ordonnee).toBe(true);
    expect(o.elements[0].blocs.map((b) => b.type)).toEqual(["paragraphe", "liste"]);
  });
  it("liste avec lignes vides entre éléments et code dans un élément", () => {
    const r = parserMarkdown("- a\n\n- b\n  ```\n  x\n  ```");
    const l = r[0] as Extract<BlocMarkdown, { type: "liste" }>;
    expect(l.elements).toHaveLength(2);
    expect(l.elements[1].blocs[1]).toMatchObject({ type: "code", contenu: "x", ouvert: false });
  });
  it("liste vide", () => {
    expect(parserMarkdown("-")).toEqual([{ type: "liste", ordonnee: false, debut: 1, elements: [{ blocs: [] }] }]);
    expect(parserMarkdown("- ")).toEqual([{ type: "liste", ordonnee: false, debut: 1, elements: [{ blocs: [] }] }]);
    expect(parserMarkdown("1.")).toMatchObject([{ type: "liste", ordonnee: true, debut: 1 }]);
  });
  it("citation avec paragraphes et liste", () => {
    expect(parserMarkdown("> a\n> b")).toEqual([{ type: "citation", blocs: [{ type: "paragraphe", inline: [t("a b")] }] }]);
    const r = parserMarkdown("> intro\n>\n> - x\n> - y");
    expect(r[0]).toMatchObject({ type: "citation" });
    expect((r[0] as Extract<BlocMarkdown, { type: "citation" }>).blocs.map((b) => b.type)).toEqual(["paragraphe", "liste"]);
  });
  it("citation seule `>`", () => {
    expect(parserMarkdown(">")).toEqual([{ type: "citation", blocs: [] }]);
    expect(parserMarkdown("> ")).toEqual([{ type: "citation", blocs: [] }]);
  });
  it("citations imbriquées", () => {
    expect(parserMarkdown("> > a")).toEqual([{ type: "citation", blocs: [{ type: "citation", blocs: [{ type: "paragraphe", inline: [t("a")] }] }] }]);
  });
  it("séparateurs", () => {
    for (const s of ["---", "***", "___", "- - -", "* * *"]) expect(parserMarkdown(s)).toEqual([{ type: "separateur" }]);
    expect(parserMarkdown("a\n\n---\n\nb").map((b) => b.type)).toEqual(["paragraphe", "separateur", "paragraphe"]);
  });
  it("tableau avec alignements", () => {
    const r = parserMarkdown("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n\nfin");
    expect(r[0]).toEqual({
      type: "tableau",
      alignements: ["gauche", "centre", "droite"],
      entetes: [[t("a")], [t("b")], [t("c")]],
      lignes: [
        [[t("1")], [t("2")], [t("3")]],
        [[t("4")], [t("5")], [t("6")]],
      ],
    });
    expect(r[1]).toEqual({ type: "paragraphe", inline: [t("fin")] });
  });
  it("tableau sans pipes de bord, avec inline et pipe échappé", () => {
    const r = parserMarkdown("a | b\n--|--\n**x** | `y` \\| z");
    expect(r[0]).toMatchObject({ type: "tableau", lignes: [[[{ type: "gras", enfants: [t("x")] }], [{ type: "code", texte: "y" }, t(" | z")]]] });
  });
  it("tableau tronqué : sans séparatrice, reste un paragraphe", () => {
    expect(parserMarkdown("| a | b |").map((b) => b.type)).toEqual(["paragraphe"]);
    expect(parserMarkdown("| a | b |\n|--").map((b) => b.type)).toEqual(["paragraphe"]);
    expect(parserMarkdown("| a | b |\n| --- |").map((b) => b.type)).toEqual(["paragraphe"]);
  });
  it("tableau tronqué : ligne incomplète laissée courte, en-tête seul sans ligne", () => {
    const r = parserMarkdown("| a | b |\n|---|---|\n| 1");
    expect(r[0]).toMatchObject({ type: "tableau", lignes: [[[t("1")]]] });
    expect(parserMarkdown("| a | b |\n|---|---|")[0]).toMatchObject({ type: "tableau", lignes: [] });
  });
  it("texte tronqué à tous les points : jamais d'exception", () => {
    const source = "# Titre\n\nTexte **gras** et *it* `code` [lien](https://x.fr) <https://y.fr>\n\n- a\n  - b\n1. c\n\n> cit\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n```js\nlet a;\n```\n\n---\n![i](http://x)";
    for (let k = 0; k <= source.length; k++) expect(() => parserMarkdown(source.slice(0, k))).not.toThrow();
  });
  it("fins de ligne Windows", () => {
    expect(parserMarkdown("a\r\n\r\nb")).toHaveLength(2);
  });
  it("le HTML brut reste du texte dans les blocs", () => {
    expect(parserMarkdown("<script>alert(1)</script>")).toEqual([{ type: "paragraphe", inline: [t("<script>alert(1)</script>")] }]);
  });
});

describe("robustesse", () => {
  const aleatoire = (graine: number) => {
    let s = graine;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  };
  const ALPHABET = ["*", "_", "`", "[", "]", "(", ")", "<", ">", "!", "~", "#", "-", "+", "|", ":", "\\", "\n", " ", "\t", "a", "b", "1", ".", "http://", "https://x.fr", "```", "**", "> ", "- ", "1. ", "&#106;", "é", "\u0000"];

  it("entrées aléatoires : aucune exception", () => {
    const r = aleatoire(42);
    for (let k = 0; k < 400; k++) {
      let s = "";
      const longueur = Math.floor(r() * 80);
      for (let j = 0; j < longueur; j++) s += ALPHABET[Math.floor(r() * ALPHABET.length)];
      expect(() => {
        parserMarkdown(s);
        parserInline(s);
      }, JSON.stringify(s)).not.toThrow();
    }
  });
  it("types non texte", () => {
    expect(parserMarkdown(undefined as unknown as string)).toEqual([]);
    expect(parserInline(null as unknown as string)).toEqual([]);
  });
  const lineaire = (nom: string, motif: string, repetitions: number) =>
    it(`reste rapide : ${nom}`, () => {
      const s = motif.repeat(repetitions);
      const debut = performance.now();
      parserMarkdown(s);
      expect(performance.now() - debut).toBeLessThan(3000);
    });
  lineaire("100 000 caractères de texte", "abcdefghi ", 10_000);
  lineaire("crochets ouvrants", "[", 100_000);
  lineaire("crochets et parenthèses", "[a](", 25_000);
  lineaire("astérisques", "*a ", 33_000);
  lineaire("doubles astérisques", "**a", 33_000);
  lineaire("soulignés", "_a ", 33_000);
  lineaire("accents graves", "`a", 50_000);
  lineaire("accents graves en paires", "``a`", 25_000);
  lineaire("tildes", "~~a", 33_000);
  lineaire("chevrons http", "<http://a", 11_000);
  lineaire("urls", "http://", 14_000);
  lineaire("listes imbriquées profondes", "- a\n  ".repeat(1) + "- a\n", 1);
  lineaire("lignes de liste", "- a\n", 25_000);
  lineaire("citations", "> a\n", 25_000);
  lineaire("tableau", "| a | b |\n|-|-|\n".concat("| 1 | 2 |\n".repeat(1)), 8_000);
  lineaire("un seul bloc de code ouvert", "```\nx\n", 20_000);
  lineaire("dièses", "#", 100_000);
  lineaire("tirets", "- ", 50_000);
  it("imbrication de listes très profonde", () => {
    let s = "";
    for (let k = 0; k < 3000; k++) s += `${" ".repeat(k * 2)}- a\n`;
    expect(() => parserMarkdown(s)).not.toThrow();
  });
  it("imbrication de citations très profonde", () => {
    expect(() => parserMarkdown(`${"> ".repeat(5000)}x`)).not.toThrow();
  });
  it("emphases imbriquées très profondes", () => {
    expect(() => parserInline(`${"*a ".repeat(5000)}${"a* ".repeat(5000)}`)).not.toThrow();
  });
});

describe("bornes de coût", () => {
  const mesure = (f: () => unknown): number => {
    let min = Infinity;
    for (let r = 0; r < 3; r++) {
      const t = performance.now();
      f();
      min = Math.min(min, performance.now() - t);
    }
    return min;
  };
  it("tableau de 500 colonnes x 9 000 lignes : plafonné et rapide", () => {
    const cols = 500;
    const ligne = (c: string) => `|${Array.from({ length: cols }, () => c).join("|")}|`;
    const md = [ligne("h"), ligne("---"), ...Array.from({ length: 9000 }, () => ligne("x"))].join("\n");
    let blocs: BlocMarkdown[] = [];
    const ms = mesure(() => (blocs = parserMarkdown(md)));
    expect(ms).toBeLessThan(200);
    const t = blocs[0];
    expect(t.type).toBe("tableau");
    if (t.type === "tableau") {
      expect(t.entetes).toHaveLength(20);
      expect(t.lignes).toHaveLength(200);
      expect(t.lignes[0]).toHaveLength(20);
    }
  });
  it("les lignes courtes restent courtes (pas de remplissage)", () => {
    const b = parserMarkdown("| a | b | c |\n|---|---|---|\n| 1 |");
    if (b[0].type === "tableau") expect(b[0].lignes[0]).toHaveLength(1);
    else throw new Error("tableau attendu");
  });
  it("une cellule est tronquée à 2 000 caractères", () => {
    const b = parserMarkdown(`| a |\n|---|\n| ${"z".repeat(10_000)} |`);
    if (b[0].type !== "tableau") throw new Error("tableau attendu");
    const n = b[0].lignes[0][0][0];
    expect(n.type === "texte" && n.texte.length).toBeLessThanOrEqual(2001);
  });
  it.each([
    ["http://[ x50000", "http://[".repeat(50_000)],
    ["[a]( x50000", "[a](".repeat(50_000)],
    ["| x100000", "|".repeat(100_000)],
    ["URL nue de 200 000 caractères", `http://${"a".repeat(200_000)}`],
    ["http://a x50000", "http://a".repeat(50_000)],
  ])("pathologie %s : sous 200 ms, sans exception", (_n, md) => {
    expect(mesure(() => parserMarkdown(md))).toBeLessThan(200);
    expect(mesure(() => parserInline(md))).toBeLessThan(200);
  });
  it("une URL nue trop longue n'est pas liée", () => {
    const r = parserInline(`http://exemple.fr/${"a".repeat(3000)}`);
    expect(r.some((x) => x.type === "lien")).toBe(false);
  });
});

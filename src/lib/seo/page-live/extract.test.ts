import { describe, expect, it } from "vitest";
import { extrairePage } from "./extract";
import { LIENS_INTERNES_MAX, TEXTE_VISIBLE_MAX } from "./types";

const URL_PAGE = "https://www.exemple.ci/blog/article";

describe("extrairePage : balises", () => {
  it("lit titre, meta description, canonique et robots", () => {
    const html = `<!doctype html><html><head><title> Mon  titre
      </title><meta name="Description" content="  Une   description ">
      <link rel="canonical" href="/blog/officiel"><meta name="robots" content="Noindex, Follow">
      <meta name="googlebot" content="nosnippet"></head><body><h1>Bonjour</h1></body></html>`;
    const p = extrairePage(html, URL_PAGE);
    expect(p.title).toBe("Mon titre");
    expect(p.metaDescription).toBe("Une description");
    expect(p.canonical).toBe("https://www.exemple.ci/blog/officiel");
    expect(p.metaRobots).toBe("noindex, follow, nosnippet");
    expect(p.noindex).toBe(true);
    expect(p.xRobotsTag).toBeNull();
  });

  it("lit X-Robots-Tag sans tenir compte de la casse du nom d'en-tête", () => {
    const p = extrairePage("<html><body>x</body></html>", URL_PAGE, { "X-Robots-Tag": "NoIndex" });
    expect(p.xRobotsTag).toBe("noindex");
    expect(p.noindex).toBe(true);
  });

  it("page indexable : pas de noindex", () => {
    const p = extrairePage("<html><head><title>T</title></head><body>Texte</body></html>", URL_PAGE);
    expect(p.noindex).toBe(false);
    expect(p.canonical).toBeNull();
    expect(p.metaRobots).toBeNull();
    expect(p.metaDescription).toBeNull();
  });
});

describe("extrairePage : titres", () => {
  it("collecte H1-H3 dans l'ordre, compactés et coupés à 200 caractères", () => {
    const long = "a".repeat(300);
    const html = `<body><h1>Un   <em>grand</em>\n titre</h1><h2>Sous 1</h2><h3>${long}</h3><h2>Sous 2</h2><h2></h2></body>`;
    const p = extrairePage(html, URL_PAGE);
    expect(p.h1).toEqual(["Un grand titre"]);
    expect(p.h2).toEqual(["Sous 1", "Sous 2"]);
    expect(p.h3[0]).toHaveLength(200);
  });

  it("borne à 10 H1, 30 H2 et 30 H3", () => {
    const rep = (n: number, t: string) => Array.from({ length: n }, (_, i) => `<${t}>t${i}</${t}>`).join("");
    const p = extrairePage(`<body>${rep(15, "h1")}${rep(40, "h2")}${rep(40, "h3")}</body>`, URL_PAGE);
    expect(p.h1).toHaveLength(10);
    expect(p.h2).toHaveLength(30);
    expect(p.h3).toHaveLength(30);
    expect(p.h1[0]).toBe("t0");
  });
});

describe("extrairePage : texte visible", () => {
  it("ignore script, style, noscript, template, svg et head", () => {
    const html = `<html><head><title>Titre caché</title><style>.a{color:red}</style></head><body>
      <script>var secret = 1;</script><style>p{}</style><noscript>Activez JS</noscript>
      <template><p>modèle</p></template><svg><text>dessin</text></svg>
      <p>Premier   paragraphe</p><p>Second</p><span>col</span><span>lé</span></body></html>`;
    const p = extrairePage(html, URL_PAGE);
    expect(p.texte).toBe("Premier paragraphe Second collé");
    expect(p.nombreMots).toBe(4);
  });

  it("lit le corps même quand head n'est pas refermé", () => {
    const p = extrairePage("<html><head><title>T</title><body><p>Visible</p></body></html>", URL_PAGE);
    expect(p.texte).toBe("Visible");
  });

  it("décode les entités et compte les mots comme l'audit", () => {
    const p = extrairePage("<body><p>L&#39;été c&apos;est l'été &amp; l'hiver, 2024 ! porte-monnaie</p></body>", URL_PAGE);
    expect(p.nombreMots).toBe(6);
    expect(p.texte).toContain("&");
  });

  it("coupe le texte mais garde le nombre de mots exact", () => {
    const p = extrairePage(`<body><p>${"mot ".repeat(100_000)}</p></body>`, URL_PAGE);
    expect(p.nombreMots).toBe(100_000);
    expect(p.texte.length).toBe(TEXTE_VISIBLE_MAX);
  });
});

describe("extrairePage : liens internes", () => {
  const html = `<html><head><base href="https://www.exemple.ci/blog/"></head><body>
    <a href="autre">  Lien   relatif </a>
    <a href="/contact#haut">Contact</a>
    <a href="https://exemple.ci/contact">Contact sans www</a>
    <a href="https://EXEMPLE.ci/img"><img src="x.png" alt="Logo maison"></a>
    <a href="https://externe.com/page">Externe</a>
    <a href="https://sous.exemple.ci/x">Sous-domaine</a>
    <a href="javascript:void(0)">js</a><a href="mailto:a@b.ci">mail</a><a href="tel:+225">tel</a>
    <a href="#ancre">fragment</a><a href="ftp://exemple.ci/f">ftp</a><a>sans href</a>
    <a href="/autre-lien"></a>
  </body></html>`;

  it("résout, déduplique, retire le fragment et filtre les externes et schémas", () => {
    const p = extrairePage(html, URL_PAGE);
    expect(p.liensInternes).toEqual([
      { url: "https://www.exemple.ci/blog/autre", ancre: "Lien relatif" },
      { url: "https://www.exemple.ci/contact", ancre: "Contact" },
      { url: "https://exemple.ci/contact", ancre: "Contact sans www" },
      { url: "https://exemple.ci/img", ancre: "Logo maison" },
      { url: "https://www.exemple.ci/autre-lien", ancre: null },
    ]);
    expect(p.liensInternesTotal).toBe(5);
  });

  it("coupe l'ancre à 120 caractères et plafonne la liste en gardant le total exact", () => {
    const liens = Array.from({ length: 80 }, (_, i) => `<a href="/p${i}">${"x".repeat(200)}</a>`).join("");
    const p = extrairePage(`<body>${liens}</body>`, URL_PAGE);
    expect(p.liensInternes).toHaveLength(LIENS_INTERNES_MAX);
    expect(p.liensInternesTotal).toBe(80);
    expect(p.liensInternes[0].ancre).toHaveLength(120);
  });

  it("fournit la première ancre non vide d'une cible répétée", () => {
    const p = extrairePage(`<body><a href="/x"></a><a href="/x">Texte</a></body>`, URL_PAGE);
    expect(p.liensInternes).toEqual([{ url: "https://www.exemple.ci/x", ancre: "Texte" }]);
  });
});

describe("extrairePage : documents difficiles", () => {
  it("ne lève pas sur un document vide, non-HTML ou une adresse illisible", () => {
    for (const h of ["", "   ", "pas du html", "<<<>>><a href=", "\u0000\u0001"]) {
      const p = extrairePage(h, URL_PAGE);
      expect(p.liensInternes).toEqual([]);
      expect(p.h1).toEqual([]);
    }
    const q = extrairePage('<body><a href="/x">x</a>Texte</body>', "pas une url");
    expect(q.liensInternes).toEqual([]);
    expect(extrairePage("", URL_PAGE)).toMatchObject({ nombreMots: 0, texte: "", title: null, noindex: false });
  });

  it("supporte des balises mal fermées", () => {
    const p = extrairePage("<body><div><p>Un<div>Deux<h1>Titre<a href='/z'>lien</body>", URL_PAGE);
    expect(p.nombreMots).toBe(3);
    expect(p.liensInternes[0]?.url).toBe("https://www.exemple.ci/z");
  });

  it("traite un gros document (environ 1 Mo répété) rapidement", () => {
    const bloc = `<div><h2>Section</h2><p>Du texte avec des mots <a href="/page">un lien</a> et encore du contenu utile.</p></div>`;
    const html = `<html><head><title>Gros</title></head><body>${bloc.repeat(Math.ceil(1_000_000 / bloc.length))}</body></html>`;
    const debut = Date.now();
    const p = extrairePage(html, URL_PAGE);
    expect(Date.now() - debut).toBeLessThan(5_000);
    expect(p.title).toBe("Gros");
    expect(p.h2).toHaveLength(30);
    expect(p.liensInternesTotal).toBe(1);
    expect(p.nombreMots).toBeGreaterThan(100_000);
  });
});

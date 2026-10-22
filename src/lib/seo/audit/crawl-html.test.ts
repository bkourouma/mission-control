import { describe, expect, it } from "vitest";
import { decodeHtml, extractHtml } from "./crawl-html";
import type { ExtractedHtml } from "./crawl-html";

/** Normalisation de test : absolue, http(s) seulement, fragment retiré. */
const normalize = (raw: string, base?: string): string | null => {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
};
const inScope = (url: string): boolean => {
  try {
    const h = new URL(url).hostname;
    return h === "example.com" || h === "www.example.com";
  } catch {
    return false;
  }
};

function run(html: string, opts: { pageUrl?: string; headers?: Record<string, string> } = {}): ExtractedHtml {
  return extractHtml({ html, pageUrl: opts.pageUrl ?? "https://example.com/dossier/page", headers: opts.headers ?? {}, normalize, inScope });
}

const PARFAITE = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>  Une page   parfaite </title>
<meta name="Description" content="  Une description   claire de la page. ">
<meta name="robots" content="index, follow">
<link rel="canonical" href="/dossier/page#haut">
<link rel="alternate" hreflang="fr" href="/dossier/page">
<link rel="alternate" hreflang="en" href="/en/page">
<link rel="stylesheet" href="/a.css">
<script src="/a.js"></script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"x"}</script>
</head>
<body>
<nav><a href="/menu">Menu</a> navigation navigation</nav>
<h1>Le titre principal</h1>
<p>Bonjour le monde, ceci est l'été du porte-parole.</p>
<img src="/i.png" alt="logo"><img src="/d.png" alt="">
<a href="/autre">Autre page</a>
<footer>Pied de page</footer>
</body></html>`;

describe("extractHtml : pages type", () => {
  it("lit une page parfaite", () => {
    const r = run(PARFAITE);
    expect(r.title).toBe("Une page parfaite");
    expect(r.titleLength).toBe(17);
    expect(r.metaDescription).toBe("Une description claire de la page.");
    expect(r.metaDescriptionLength).toBe(34);
    expect(r.h1).toBe("Le titre principal");
    expect(r.h1Count).toBe(1);
    expect(r.canonical).toBe("https://example.com/dossier/page");
    expect(r.robotsMeta).toBe("index, follow");
    expect(r.noindex).toBe(false);
    expect(r.nofollowAll).toBe(false);
    expect(r.lang).toBe("fr");
    expect(r.hreflang).toEqual([
      { lang: "fr", url: "https://example.com/dossier/page" },
      { lang: "en", url: "https://example.com/en/page" },
    ]);
    expect(r.imagesCount).toBe(2);
    expect(r.imagesWithoutAlt).toBe(0);
    expect(r.schemaTypes).toEqual(["Article"]);
    expect(r.schemaInvalidCount).toBe(0);
    expect(r.mixedContentCount).toBe(0);
    expect(r.resources).toEqual({
      css: ["https://example.com/a.css"],
      js: ["https://example.com/a.js"],
      images: ["https://example.com/i.png", "https://example.com/d.png"],
    });
    expect(r.links.map((l) => l.toUrl)).toEqual(["https://example.com/menu", "https://example.com/autre"]);
    expect(r.internalLinksOut).toBe(2);
    expect(r.externalLinksOut).toBe(0);
    // Texte visible : titre, paragraphe, lien « Autre page » (hors nav et footer)
    expect(r.wordCount).toBe(3 + 8 + 2);
    expect(r.contentHash).toMatch(/^[0-9a-f]{40}$/);
  });

  it("lit une page pauvre", () => {
    const r = run("<html><body><p>Peu</p></body></html>");
    expect(r.title).toBeNull();
    expect(r.titleLength).toBeNull();
    expect(r.metaDescription).toBeNull();
    expect(r.h1).toBeNull();
    expect(r.h1Count).toBe(0);
    expect(r.canonical).toBeNull();
    expect(r.robotsMeta).toBeNull();
    expect(r.xRobotsTag).toBeNull();
    expect(r.lang).toBeNull();
    expect(r.hreflang).toEqual([]);
    expect(r.links).toEqual([]);
    expect(r.wordCount).toBe(1);
  });

  it("titre ou description vides donnent null, un H1 vide n'est pas compté", () => {
    const r = run('<head><title>  </title><meta name="description" content=" "></head><body><h1> </h1><h1>Un</h1><h1>Deux</h1></body>');
    expect(r.title).toBeNull();
    expect(r.titleLength).toBeNull();
    expect(r.metaDescription).toBeNull();
    expect(r.metaDescriptionLength).toBeNull();
    expect(r.h1).toBe("Un");
    expect(r.h1Count).toBe(2);
  });

  it("garde le premier titre seulement", () => {
    expect(run("<title>Un</title><title>Deux</title>").title).toBe("Un");
  });
});

describe("extractHtml : liens", () => {
  it("dédoublonne, garde la première ancre non vide, nofollow seulement si toutes les occurrences", () => {
    const r = run(`<body>
      <a href="/x" rel="nofollow">  </a>
      <a href="/x" rel="NoFollow noopener">Première ancre</a>
      <a href="/x#frag">Autre</a>
      <a href="/y" rel="nofollow">Y</a>
      <a href="/y" rel="nofollow">Y bis</a>
      <a href="/z"><img src="/z.png" alt="Le Z"></a>
      <a href="https://ailleurs.test/p#a">Dehors</a>
    </body>`);
    expect(r.links).toEqual([
      { toUrl: "https://example.com/x", isInternal: true, nofollow: false, anchor: "Première ancre" },
      { toUrl: "https://example.com/y", isInternal: true, nofollow: true, anchor: "Y" },
      { toUrl: "https://example.com/z", isInternal: true, nofollow: false, anchor: "Le Z" },
      { toUrl: "https://ailleurs.test/p", isInternal: false, nofollow: false, anchor: "Dehors" },
    ]);
    expect(r.internalLinksOut).toBe(3);
    expect(r.externalLinksOut).toBe(1);
  });

  it("ignore les liens vides et les schémas non web, lit area, ancre vide = null", () => {
    const r = run(`<body>
      <a href="">v</a><a href="#">d</a><a href="#haut">h</a><a href="javascript:void(0)">j</a>
      <a href="mailto:a@b.c">m</a><a href="tel:+33">t</a><a href="sms:1">s</a><a href="data:text/html,x">d</a>
      <a href="/vide"></a>
      <map><area href="/zone" alt="Zone"></map>
    </body>`);
    expect(r.links).toEqual([
      { toUrl: "https://example.com/vide", isInternal: true, nofollow: false, anchor: null },
      { toUrl: "https://example.com/zone", isInternal: true, nofollow: false, anchor: "Zone" },
    ]);
  });

  it("limite l'ancre à 120 caractères et ignore les adresses externes trop longues, sans plafonner la liste", () => {
    const long = "mot ".repeat(100);
    const tooLong = `https://ailleurs.test/${"a".repeat(2100)}`;
    let liens = "";
    for (let i = 0; i < 500; i++) liens += `<a href="/p${i}">L${i}</a>`;
    const r = run(`<body><a href="/long">${long}</a><a href="${tooLong}">x</a>${liens}</body>`);
    expect(r.links[0].anchor).toHaveLength(120);
    expect(r.externalLinksOut).toBe(0);
    expect(r.internalLinksOut).toBe(501);
    expect(r.links).toHaveLength(501);
  });

  it("résout les liens relatifs et la balise base", () => {
    const sans = run('<body><a href="../haut">a</a><a href="frere">b</a><a href="//cdn.test/x">c</a></body>', {
      pageUrl: "https://example.com/a/b/c",
    });
    expect(sans.links.map((l) => l.toUrl)).toEqual(["https://example.com/a/haut", "https://example.com/a/b/frere", "https://cdn.test/x"]);
    const avec = run('<head><base href="/autre/"></head><body><a href="rel">a</a></body>', { pageUrl: "https://example.com/a/b/c" });
    expect(avec.links.map((l) => l.toUrl)).toEqual(["https://example.com/autre/rel"]);
    const canon = run('<head><base href="https://www.example.com/base/"><link rel="canonical" href="p"></head>');
    expect(canon.canonical).toBe("https://www.example.com/base/p");
  });
});

describe("extractHtml : balises", () => {
  it("canonique relative et absolue", () => {
    expect(run('<link rel="canonical" href="/a/b">', { pageUrl: "https://example.com/x" }).canonical).toBe("https://example.com/a/b");
    expect(run('<link rel="Canonical" href="http://example.com/c#f">').canonical).toBe("http://example.com/c");
    expect(run('<link rel="canonical" href="">').canonical).toBeNull();
  });

  it("hreflang : x-default conservé, lang tel qu'écrit, sans doublon exact, deux adresses pour une langue gardées", () => {
    const r = run(`<head>
      <link rel="alternate" hreflang="x-default" href="/">
      <link rel="alternate" hreflang="fr-FR" href="/fr">
      <link rel="alternate" hreflang="fr-FR" href="/fr">
      <link rel="alternate" hreflang="fr-FR" href="/fr2">
      <link rel="alternate" href="/sans">
      <link rel="alternate" type="application/rss+xml" href="/rss">
    </head>`);
    expect(r.hreflang).toEqual([
      { lang: "x-default", url: "https://example.com/" },
      { lang: "fr-FR", url: "https://example.com/fr" },
      { lang: "fr-FR", url: "https://example.com/fr2" },
    ]);
  });

  it("lang vide ou absent donne null, sinon tel qu'écrit", () => {
    expect(run('<html lang=""><body>x</body></html>').lang).toBeNull();
    expect(run("<html><body>x</body></html>").lang).toBeNull();
    expect(run('<html lang="EN_us"><body>x</body></html>').lang).toBe("EN_us");
  });

  it("meta robots et googlebot", () => {
    const r = run('<meta name="ROBOTS" content="NoIndex, Follow"><meta name="googlebot" content="nofollow">');
    expect(r.robotsMeta).toBe("noindex, follow, nofollow");
    expect(r.noindex).toBe(true);
    expect(r.nofollowAll).toBe(true);
    const none = run('<meta name="robots" content="none">');
    expect(none.noindex).toBe(true);
    expect(none.nofollowAll).toBe(true);
    const ok = run('<meta name="robots" content="index, nofollowx">');
    expect(ok.noindex).toBe(false);
    expect(ok.nofollowAll).toBe(false);
    expect(run('<meta name="bingbot" content="noindex">').noindex).toBe(false);
  });

  it("X-Robots-Tag, avec préfixes de robot", () => {
    expect(run("", { headers: { "x-robots-tag": "NoIndex, nofollow" } })).toMatchObject({
      xRobotsTag: "noindex, nofollow",
      noindex: true,
      nofollowAll: true,
    });
    expect(run("", { headers: { "x-robots-tag": "bingbot: noindex" } }).noindex).toBe(false);
    expect(run("", { headers: { "x-robots-tag": "googlebot: noindex" } }).noindex).toBe(true);
    expect(run("", { headers: { "x-robots-tag": "mission-control-audit: none" } }).noindex).toBe(true);
    const mix = run("", { headers: { "x-robots-tag": "bingbot: noindex, googlebot: nofollow" } });
    expect(mix.noindex).toBe(false);
    expect(mix.nofollowAll).toBe(true);
    // directive avec valeur qui contient « : » : ce n'est pas un robot
    expect(run("", { headers: { "x-robots-tag": "unavailable_after: 25 Jun 2030 15:00:00 PST" } }).noindex).toBe(false);
    expect(run("", { headers: { "x-robots-tag": "unavailable_after: 25 Jun 2030 15:00:00 PST, noindex" } }).noindex).toBe(true);
    expect(run("").xRobotsTag).toBeNull();
  });
});

describe("extractHtml : données structurées", () => {
  it("JSON-LD valide, @graph, tableaux, objets imbriqués, forme courte, sans doublon", () => {
    const r = run(`<head>
      <script type="application/ld+json">﻿  {"@context":"https://schema.org","@graph":[
        {"@type":"Organization","name":"O"},
        {"@type":["WebSite","https://schema.org/SearchAction"],"potentialAction":{"@type":"SearchAction"}},
        {"@type":"https://schema.org/Product","offers":{"@type":"Offer"}}]}  </script>
      <script type="application/ld+json">[{"@type":"Organization"},{"@type":"BreadcrumbList"}]</script>
    </head>`);
    expect(r.schemaTypes).toEqual(["Organization", "WebSite", "SearchAction", "Product", "Offer", "BreadcrumbList"]);
    expect(r.schemaInvalidCount).toBe(0);
  });

  it("compte les blocs illisibles, y compris vides ou non fermés", () => {
    const r = run(`<script type="application/ld+json">{ pas du json </script>
      <script type="application/ld+json"></script>
      <script type="application/ld+json">{"@type":"Thing"}</script>
      <script type="text/javascript">{"@type":"Ignore"}</script>`);
    expect(r.schemaInvalidCount).toBe(2);
    expect(r.schemaTypes).toEqual(["Thing"]);
    expect(run('<script type="application/ld+json">{"@ty').schemaInvalidCount).toBe(1);
  });

  it("ajoute les types microdata", () => {
    const r = run(`<body><div itemscope itemtype="https://schema.org/Product"><span itemscope itemtype="http://schema.org/Offer https://schema.org/AggregateOffer"></span></div></body>`);
    expect(r.schemaTypes).toEqual(["Product", "Offer", "AggregateOffer"]);
  });
});

describe("extractHtml : images et contenu mixte", () => {
  it("compte les images sans attribut alt (alt vide = décoratif)", () => {
    const r = run('<body><img src="/a"><img src="/b" alt=""><img src="/c" alt="ok"><img src="/d" alt></body>');
    expect(r.imagesCount).toBe(4);
    expect(r.imagesWithoutAlt).toBe(1);
  });

  const MIXTE = `<head><link rel="stylesheet" href="http://x.test/a.css"><link rel="canonical" href="http://example.com/"></head>
    <body><img src="http://x.test/i.png"><script src="http://x.test/a.js"></script><iframe src="http://x.test/f"></iframe>
    <video src="http://x.test/v"><source src="http://x.test/s"></video><audio src="http://x.test/au"></audio>
    <embed src="http://x.test/e"><object data="http://x.test/o"></object>
    <a href="http://x.test/lien">lien</a><img src="https://x.test/ok.png"><img src="/rel.png"></body>`;

  it("compte les ressources en http:// sur une page https, pas les liens", () => {
    expect(run(MIXTE).mixedContentCount).toBe(9);
  });

  it("ne compte rien sur une page http", () => {
    expect(run(MIXTE, { pageUrl: "http://example.com/" }).mixedContentCount).toBe(0);
  });

  it("limite les listes de ressources à 200 et supprime les doublons", () => {
    let html = "<body>";
    for (let i = 0; i < 300; i++) html += `<img src="/i${i}.png"><img src="/i${i}.png">`;
    html += '<img src="data:image/png;base64,AAAA"></body>';
    const r = run(html);
    expect(r.resources.images).toHaveLength(200);
    expect(r.imagesCount).toBe(601);
  });
});

describe("extractHtml : texte, mots et empreinte", () => {
  it("la navigation, le pied, le latéral et les scripts ne changent ni mots ni hash", () => {
    const base = "<body><main><h1>Titre</h1><p>Un deux trois.</p></main></body>";
    const avec = `<body><nav>menu long ici</nav><div role="navigation">autre menu</div><main><h1>Titre</h1><p>Un  deux
      trois.</p></main><aside>côté</aside><footer>bas de page</footer><script>var a = "mots mots";</script><style>p{}</style>
      <noscript>sans js</noscript><template>gabarit</template><svg><text>dessin</text></svg></body>`;
    const a = run(base);
    const b = run(avec);
    expect(a.wordCount).toBe(4);
    expect(b.wordCount).toBe(4);
    expect(b.contentHash).toBe(a.contentHash);
  });

  it("le hash ignore la casse et les espaces, change avec le contenu", () => {
    const a = run("<body><p>Bonjour   MONDE</p></body>");
    const b = run("<body><p>bonjour monde</p></body>");
    const c = run("<body><p>bonjour univers</p></body>");
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBe(c.contentHash);
  });

  it("compte les mots Unicode, apostrophes et traits d'union internes", () => {
    const r = run("<body><p>L'été d'Émilie : porte-monnaie, 3,5 € — naïve 日本語</p></body>");
    // l'été, d'émilie, porte-monnaie, 3, 5, naïve, 日本語
    expect(r.wordCount).toBe(7);
  });

  it("sépare les mots de blocs voisins mais pas ceux d'éléments en ligne", () => {
    expect(run("<body><p>un</p><p>deux</p></body>").wordCount).toBe(2);
    expect(run("<body><p>caf<b>é</b></p></body>").wordCount).toBe(1);
  });

  it("wordCount null sans body ni texte, 0 avec body vide, contentHash null", () => {
    const vide = run("<html><head><title>t</title></head></html>");
    expect(vide.wordCount).toBeNull();
    expect(vide.contentHash).toBeNull();
    const body = run("<body><nav>x</nav></body>");
    expect(body.wordCount).toBe(0);
    expect(body.contentHash).toBeNull();
    expect(run("").wordCount).toBeNull();
  });

  it("décode les entités", () => {
    const r = run("<head><title>A &amp; B &eacute;</title></head><body><p>caf&eacute;&nbsp;noir</p></body>");
    expect(r.title).toBe("A & B é");
    expect(r.wordCount).toBe(2);
  });
});

describe("extractHtml : robustesse", () => {
  it("supporte un HTML cassé, des balises non fermées et des entrées absurdes", () => {
    const r = run('<html><head><title>Cassé<body><div><p>Texte <b>gras <a href="/x">lien<h1>Titre<div></span></p></table><img src=');
    expect(r).toBeTruthy();
    expect(Array.isArray(r.links)).toBe(true);
    expect(() => run("<<<>>>&&&<a href=<a>\u0000<script", { pageUrl: "pas une url" })).not.toThrow();
    expect(() => run("<a href='http://[::1'>x</a>")).not.toThrow();
  });

  it("ne lève pas si normalize ou inScope échouent", () => {
    const r = extractHtml({
      html: '<a href="/x">x</a><link rel="canonical" href="/c">',
      pageUrl: "https://example.com/",
      headers: {},
      normalize: () => {
        throw new Error("boom");
      },
      inScope: () => {
        throw new Error("boom");
      },
    });
    expect(r.canonical).toBeNull();
    expect(r.links).toHaveLength(1);
    expect(r.links[0].isInternal).toBe(false);
  });

  it("traite un document d'environ 5 Mo sans erreur et en temps raisonnable", () => {
    const bloc = '<div class="c"><h2>Section</h2><p>Du texte <b>gras</b> et <a href="/p/%N%" rel="nofollow">un lien %N%</a> <img src="/i%N%.png" alt="x"></p></div>\n';
    const parts: string[] = ['<!doctype html><html lang="fr"><head><title>Énorme</title></head><body><h1>Gros</h1>'];
    let taille = 0;
    let n = 0;
    while (taille < 5 * 1024 * 1024) {
      const b = bloc.replace(/%N%/g, String(n++ % 20000));
      parts.push(b);
      taille += b.length;
    }
    parts.push("</body></html>");
    const t0 = Date.now();
    const r = run(parts.join(""));
    const ms = Date.now() - t0;
    expect(r.title).toBe("Énorme");
    expect(r.h1Count).toBe(1);
    expect(r.internalLinksOut).toBe(20000);
    expect(r.links).toHaveLength(20000);
    expect(r.wordCount).toBeGreaterThan(100000);
    expect(r.resources.images).toHaveLength(200);
    expect(ms).toBeLessThan(15000);
  });
});

describe("decodeHtml", () => {
  it("utilise le charset de l'en-tête (ISO-8859-1)", () => {
    const body = Buffer.from("<p>café</p>", "latin1");
    expect(decodeHtml(body, "text/html; charset=ISO-8859-1")).toBe("<p>café</p>");
    expect(decodeHtml(body, 'text/html; charset="iso-8859-1"')).toBe("<p>café</p>");
  });

  it("l'en-tête l'emporte sur la balise meta", () => {
    const body = Buffer.from('<meta charset="utf-8"><p>café</p>', "latin1");
    expect(decodeHtml(body, "text/html; charset=iso-8859-1")).toContain("café");
  });

  it("lit <meta charset> puis <meta http-equiv=content-type>", () => {
    const a = Buffer.from('<html><head><meta charset="iso-8859-1"></head><p>café</p>', "latin1");
    expect(decodeHtml(a, "text/html")).toContain("café");
    const b = Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=windows-1252"><p>café</p>', "latin1");
    expect(decodeHtml(b, undefined)).toContain("café");
  });

  it("ne cherche la balise meta que dans les 2048 premiers octets", () => {
    const loin = Buffer.from(`${" ".repeat(3000)}<meta charset="iso-8859-1"><p>café</p>`, "latin1");
    expect(decodeHtml(loin, undefined)).toContain("caf�");
  });

  it("UTF-8 par défaut, BOM retiré", () => {
    const body = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("<p>café — 日本</p>", "utf8")]);
    expect(decodeHtml(body, undefined)).toBe("<p>café — 日本</p>");
    expect(decodeHtml(body, "text/html; charset=utf-8")).toBe("<p>café — 日本</p>");
  });

  it("libellé inconnu : UTF-8, sans erreur", () => {
    const body = Buffer.from("<p>café</p>", "utf8");
    expect(decodeHtml(body, "text/html; charset=inventé-42")).toBe("<p>café</p>");
    expect(decodeHtml(Buffer.from('<meta charset="zzz"><p>é</p>', "utf8"), undefined)).toContain("é");
    expect(decodeHtml(Buffer.alloc(0), undefined)).toBe("");
  });
});

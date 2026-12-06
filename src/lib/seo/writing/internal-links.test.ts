import { describe, expect, it } from "vitest";
import {
  MAX_LINK_SUGGESTIONS,
  insertLinkInHtml,
  isMeaningfulAnchor,
  knownInternalUrls,
  pageExclusionReason,
  planInternalLinks,
  suggestIncomingLinks,
  suggestOutgoingLinks,
  urlKey,
  type LinkDocument,
  type LinkIndexPage,
} from "./internal-links";

const DOMAIN = "exemple.fr";

function page(path: string, extra: Partial<LinkIndexPage> = {}): LinkIndexPage {
  return {
    url: `https://exemple.fr${path}`,
    finalUrl: null,
    title: null,
    h1: null,
    metaDescription: null,
    inlinks: 0,
    linkRank: null,
    indexable: true,
    statusCode: 200,
    redirectChain: [],
    canonical: null,
    fetchError: null,
    blockedByRobots: false,
    contentType: "text/html; charset=utf-8",
    keywords: [],
    ...extra,
  };
}

function doc(html: string, extra: Partial<LinkDocument> = {}): LinkDocument {
  return { html, title: "Guide du crédit immobilier", keyword: "crédit immobilier", siteDomain: DOMAIN, ...extra };
}

const ARTICLE =
  "<h1>Guide du crédit immobilier</h1>" +
  "<p>Avant d'emprunter, comparez l'assurance emprunteur proposée par votre banque avec celle des courtiers. Le prêt à taux zéro reste un levier précieux.</p>" +
  "<h2>Les frais annexes</h2>" +
  "<p>Pensez aussi aux frais de notaire, qui pèsent lourd dans le budget d'un achat.</p>" +
  "<ul><li>Le calcul des mensualités dépend de la durée choisie.</li></ul>";

const PAGES: LinkIndexPage[] = [
  page("/assurance-emprunteur", { title: "Assurance emprunteur : comparer les offres | ExempleBanque", h1: "Assurance emprunteur", inlinks: 12, linkRank: 60 }),
  page("/pret-a-taux-zero", { title: "Le prêt à taux zéro en 2026", h1: "Prêt à taux zéro", keywords: ["prêt à taux zéro"] }),
  page("/frais-de-notaire", { title: "Frais de notaire : le calcul détaillé", h1: "Frais de notaire" }),
  page("/mensualites", { title: "Calculer ses mensualités", h1: "Mensualités d'un prêt", keywords: ["mensualités"] }),
  page("/contact", { title: "Contact", h1: "Nous contacter" }),
];

describe("urlKey", () => {
  it("ignore protocole, www, barre finale, fragment et paramètres de suivi", () => {
    const key = urlKey("https://exemple.fr/blog/article");
    expect(urlKey("http://www.exemple.fr/blog/article/")).toBe(key);
    expect(urlKey("https://exemple.fr/blog/article?utm_source=x#haut")).toBe(key);
    expect(urlKey("/blog/article/", DOMAIN)).toBe(key);
    expect(urlKey("blog/article", "https://www.exemple.fr")).toBe(key);
    expect(urlKey("https://exemple.fr/")).toBe("exemple.fr");
  });
  it("garde les paramètres utiles et la casse du chemin, rejette ce qui n'est pas http(s)", () => {
    expect(urlKey("https://exemple.fr/liste?page=2")).toBe("exemple.fr/liste?page=2");
    expect(urlKey("https://exemple.fr/Liste")).not.toBe(urlKey("https://exemple.fr/liste"));
    expect(urlKey("mailto:a@b.fr")).toBeNull();
    expect(urlKey("#ancre")).toBeNull();
    expect(urlKey("/relatif")).toBeNull();
  });
});

describe("pageExclusionReason et knownInternalUrls", () => {
  it("accepte une page saine", () => {
    expect(pageExclusionReason(page("/ok"))).toBeNull();
  });
  it("écarte erreurs, redirections, robots, noindex, canonique ailleurs et non HTML", () => {
    expect(pageExclusionReason(page("/a", { statusCode: 404 }))).toBe("error");
    expect(pageExclusionReason(page("/a", { statusCode: null }))).toBe("error");
    expect(pageExclusionReason(page("/a", { fetchError: "Délai dépassé." }))).toBe("error");
    expect(pageExclusionReason(page("/a", { statusCode: 301 }))).toBe("redirect");
    expect(pageExclusionReason(page("/a", { redirectChain: ["https://exemple.fr/a"] }))).toBe("redirect");
    expect(pageExclusionReason(page("/a", { finalUrl: "https://exemple.fr/b" }))).toBe("redirect");
    expect(pageExclusionReason(page("/a", { blockedByRobots: true }))).toBe("blocked");
    expect(pageExclusionReason(page("/a", { indexable: false }))).toBe("not_indexable");
    expect(pageExclusionReason(page("/a", { canonical: "https://exemple.fr/autre" }))).toBe("canonical_elsewhere");
    expect(pageExclusionReason(page("/a", { contentType: "application/pdf" }))).toBe("not_html");
  });
  it("une canonique vers soi-même (www, barre finale, relative) ne l'exclut pas", () => {
    expect(pageExclusionReason(page("/a", { canonical: "https://www.exemple.fr/a/" }))).toBeNull();
    expect(pageExclusionReason(page("/a", { canonical: "/a" }))).toBeNull();
    expect(pageExclusionReason(page("/a", { finalUrl: "https://exemple.fr/a/" }))).toBeNull();
  });
  it("knownInternalUrls ne garde que les pages utilisables, sans doublon", () => {
    const urls = knownInternalUrls([page("/a"), page("/a/"), page("/b", { statusCode: 404 }), page("/c", { indexable: false }), page("/d")]);
    expect(urls).toEqual(["https://exemple.fr/a", "https://exemple.fr/d"]);
  });
});

describe("suggestOutgoingLinks", () => {
  it("propose des pages pertinentes avec une ancre exacte, un passage et des positions cohérentes", () => {
    const out = suggestOutgoingLinks(PAGES, doc(ARTICLE));
    const byUrl = new Map(out.map((s) => [s.url, s]));
    expect([...byUrl.keys()].sort()).toEqual([
      "https://exemple.fr/assurance-emprunteur",
      "https://exemple.fr/frais-de-notaire",
      "https://exemple.fr/mensualites",
      "https://exemple.fr/pret-a-taux-zero",
    ]);
    for (const s of out) {
      expect(s.passage).toContain(s.anchor);
      expect(s.passage.slice(s.anchorOffset, s.anchorOffset + s.anchor.length)).toBe(s.anchor);
      expect(s.score).toBeGreaterThanOrEqual(30);
      expect(s.score).toBeLessThanOrEqual(100);
      expect(insertLinkInHtml(ARTICLE, s)).toContain(`<a href="${s.url}">${s.anchor}</a>`);
    }
    expect(byUrl.get("https://exemple.fr/pret-a-taux-zero")?.anchor).toBe("prêt à taux zéro");
    expect(byUrl.get("https://exemple.fr/pret-a-taux-zero")?.fromTrackedKeyword).toBe(true);
    expect(byUrl.get("https://exemple.fr/assurance-emprunteur")?.anchor).toBe("assurance emprunteur");
    expect(byUrl.get("https://exemple.fr/frais-de-notaire")?.anchor).toBe("frais de notaire");
  });

  it("est triée par score décroissant et déterministe", () => {
    const a = suggestOutgoingLinks(PAGES, doc(ARTICLE));
    const b = suggestOutgoingLinks([...PAGES].reverse(), doc(ARTICLE));
    expect(a).toEqual(b);
    for (let i = 1; i < a.length; i++) expect(a[i - 1]!.score).toBeGreaterThanOrEqual(a[i]!.score);
  });

  it("n'écrit jamais dans un titre ni dans un lien existant", () => {
    const html = "<h2>Assurance emprunteur</h2><p>Voyez <a href=\"/autre\">l'assurance emprunteur</a> ici.</p>";
    expect(suggestOutgoingLinks(PAGES, doc(html))).toEqual([]);
    const withPlain = `${html}<p>L'assurance emprunteur se négocie.</p>`;
    const out = suggestOutgoingLinks(PAGES, doc(withPlain));
    expect(out).toHaveLength(1);
    expect(out[0]!.passage).toBe("L'assurance emprunteur se négocie.");
    expect(out[0]!.anchor).toBe("assurance emprunteur");
  });

  it("ne reprend pas dans l'ancre l'élision (« l'assurance » donne « assurance »)", () => {
    const out = suggestOutgoingLinks(PAGES, doc("<p>Découvrez l'assurance emprunteur dès aujourd'hui.</p>", { title: "Assurance emprunteur : le guide" }));
    expect(out[0]?.anchor).toBe("assurance emprunteur");
  });

  it("n'utilise jamais les pages exclues", () => {
    const bad = [
      page("/404", { title: "Assurance emprunteur", statusCode: 404 }),
      page("/redir", { title: "Assurance emprunteur", statusCode: 301 }),
      page("/noindex", { title: "Assurance emprunteur", indexable: false }),
      page("/robots", { title: "Assurance emprunteur", blockedByRobots: true }),
      page("/canon", { title: "Assurance emprunteur", canonical: "https://exemple.fr/ailleurs" }),
      page("/pdf", { title: "Assurance emprunteur", contentType: "application/pdf" }),
      page("/erreur", { title: "Assurance emprunteur", fetchError: "Délai dépassé." }),
    ];
    expect(suggestOutgoingLinks(bad, doc(ARTICLE))).toEqual([]);
  });

  it("pas d'auto-lien : sourceUrl (relatif ou absolu) et slug", () => {
    const pages = [page("/assurance-emprunteur", { title: "Assurance emprunteur" }), page("/blog/mon-guide", { title: "Assurance emprunteur" })];
    expect(suggestOutgoingLinks(pages, doc(ARTICLE, { sourceUrl: "https://www.exemple.fr/assurance-emprunteur/" })).map((s) => s.url)).toEqual(["https://exemple.fr/blog/mon-guide"]);
    expect(suggestOutgoingLinks(pages, doc(ARTICLE, { sourceUrl: "/blog/mon-guide" })).map((s) => s.url)).toEqual(["https://exemple.fr/assurance-emprunteur"]);
    expect(suggestOutgoingLinks(pages, doc(ARTICLE, { slug: "mon-guide" })).map((s) => s.url)).toEqual(["https://exemple.fr/assurance-emprunteur"]);
  });

  it("une page déjà liée dans le texte (absolue, relative, www) n'est plus proposée", () => {
    const html = `${ARTICLE}<p>Voir <a href="/assurance-emprunteur/">notre page</a> et <a href="https://www.exemple.fr/frais-de-notaire?utm_source=n">celle-ci</a>.</p>`;
    const plan = planInternalLinks(PAGES, doc(html));
    const urls = plan.outgoing.map((s) => s.url);
    expect(urls).not.toContain("https://exemple.fr/assurance-emprunteur");
    expect(urls).not.toContain("https://exemple.fr/frais-de-notaire");
    expect(urls).toContain("https://exemple.fr/pret-a-taux-zero");
    expect(plan.alreadyLinkedUrls.sort()).toEqual(["https://exemple.fr/assurance-emprunteur", "https://exemple.fr/frais-de-notaire"]);
  });

  it("ancres variées, une seule suggestion par phrase, jamais le mot-clé cible comme ancre", () => {
    const pages = [
      page("/a", { title: "Crédit immobilier : le guide", keywords: ["crédit immobilier"] }),
      page("/b", { title: "Prêt immobilier", keywords: ["crédit immobilier"] }),
      page("/c", { title: "Assurance emprunteur", keywords: ["assurance emprunteur"] }),
      page("/d", { title: "Assurance emprunteur : offres", keywords: ["assurance emprunteur"] }),
    ];
    const html = "<p>Le crédit immobilier demande de comparer l'assurance emprunteur et les offres.</p><p>Une assurance emprunteur bien choisie réduit le coût.</p>";
    const out = suggestOutgoingLinks(pages, doc(html));
    const anchors = out.map((s) => s.anchor.toLowerCase());
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(anchors).not.toContain("crédit immobilier");
    const passages = out.map((s) => s.passage);
    expect(new Set(passages).size).toBe(passages.length);
    expect(out.length).toBeGreaterThan(0);
  });

  it("borne à 10 suggestions", () => {
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima"];
    const pages = words.map((w) => page(`/${w}`, { title: `Produit ${w}rama`, keywords: [`produit ${w}rama`] }));
    const html = words.map((w) => `<p>Découvrez notre produit ${w}rama dès maintenant.</p>`).join("");
    const out = suggestOutgoingLinks(pages, doc(html));
    expect(out).toHaveLength(MAX_LINK_SUGGESTIONS);
  });

  it("le bonus de maillage départage mais ne remplace pas la pertinence", () => {
    const pages = [
      page("/faible", { title: "Assurance emprunteur", inlinks: 0 }),
      page("/forte", { title: "Assurance emprunteur", inlinks: 500, linkRank: 100 }),
      page("/hors-sujet", { title: "Recette de cuisine", inlinks: 900, linkRank: 100 }),
    ];
    const out = suggestOutgoingLinks(pages, doc("<p>Comparez l'assurance emprunteur.</p>"));
    expect(out.map((s) => s.url)).toEqual(["https://exemple.fr/forte"]);
    expect(out[0]!.score).toBeLessThanOrEqual(100);
    // Même ancre pour les deux pages : la seconde est écartée (ancres variées), et la page hors sujet ne passe jamais.
    expect(suggestOutgoingLinks(pages, doc("<p>Comparez l'assurance emprunteur.</p><p>Une assurance emprunteur se négocie.</p>")).map((s) => s.url)).toEqual(["https://exemple.fr/forte"]);
  });

  it("sous le seuil de pertinence : rien", () => {
    expect(suggestOutgoingLinks([page("/x", { title: "Recette de tarte aux pommes" })], doc(ARTICLE))).toEqual([]);
    expect(suggestOutgoingLinks([], doc(ARTICLE))).toEqual([]);
    expect(suggestOutgoingLinks(PAGES, doc(""))).toEqual([]);
  });

  it("un titre sans la marque : « | ExempleBanque » ne pèse pas", () => {
    const out = suggestOutgoingLinks([page("/m", { title: "Assurance emprunteur | ExempleBanque" })], doc("<p>L'assurance emprunteur se compare.</p>"));
    expect(out).toHaveLength(1);
  });
});

describe("insertLinkInHtml", () => {
  const base = { url: "https://exemple.fr/p", anchor: "assurance emprunteur", passage: "Comparez l'assurance emprunteur dès maintenant." };

  it("insère le lien autour de l'ancre, sans toucher au reste", () => {
    const html = "<p>Intro.</p><p>Comparez l'assurance emprunteur dès maintenant.</p>";
    expect(insertLinkInHtml(html, base)).toBe('<p>Intro.</p><p>Comparez l\'<a href="https://exemple.fr/p">assurance emprunteur</a> dès maintenant.</p>');
  });

  it("gère les entités (le passage est décodé, le HTML garde ses entités)", () => {
    const html = "<p>Un cr&eacute;dit &amp; une assurance emprunteur&nbsp;: d&#233;couvrez-les.</p>";
    const nbsp = String.fromCharCode(0xa0);
    const out = insertLinkInHtml(html, { url: "https://exemple.fr/p?a=1&b=2", anchor: "crédit & une assurance emprunteur", passage: `Un crédit & une assurance emprunteur${nbsp}: découvrez-les.` });
    expect(out).toBe('<p>Un <a href="https://exemple.fr/p?a=1&amp;b=2">cr&eacute;dit &amp; une assurance emprunteur</a>&nbsp;: d&#233;couvrez-les.</p>');
  });

  it("gère les balises <strong> autour de l'ancre, ou autour d'autres mots", () => {
    const strongAround = "<p>Comparez <strong>l'assurance emprunteur</strong> dès maintenant.</p>";
    expect(insertLinkInHtml(strongAround, base)).toBe('<p>Comparez <strong>l\'<a href="https://exemple.fr/p">assurance emprunteur</a></strong> dès maintenant.</p>');
    const strongElsewhere = "<p>Comparez l'assurance emprunteur <strong>dès maintenant</strong>.</p>";
    expect(insertLinkInHtml(strongElsewhere, { ...base, passage: "Comparez l'assurance emprunteur dès maintenant." })).toBe(
      '<p>Comparez l\'<a href="https://exemple.fr/p">assurance emprunteur</a> <strong>dès maintenant</strong>.</p>',
    );
  });

  it("renvoie null si l'ancre ou le passage est absent", () => {
    expect(insertLinkInHtml("<p>Autre texte.</p>", base)).toBeNull();
    expect(insertLinkInHtml("<p>Comparez l'assurance emprunteur dès maintenant.</p>", { ...base, anchor: "assurance habitation" })).toBeNull();
    expect(insertLinkInHtml("<p>Comparez l'assurance emprunteur dès maintenant.</p>", { ...base, anchor: "" })).toBeNull();
    expect(insertLinkInHtml("", base)).toBeNull();
  });

  it("renvoie null si l'ancre n'est que dans un lien existant, dans un titre mal ciblé ou à cheval sur une balise", () => {
    expect(insertLinkInHtml("<p>Comparez l'<a href=\"/x\">assurance emprunteur</a> dès maintenant.</p>", base)).toBeNull();
    expect(insertLinkInHtml("<p>Comparez l'<strong>assurance</strong> emprunteur dès maintenant.</p>", base)).toBeNull();
  });

  it("prend la première occurrence hors lien dans le passage", () => {
    const html = '<p>Voir <a href="/x">assurance emprunteur</a>, puis assurance emprunteur ensuite.</p>';
    const out = insertLinkInHtml(html, { url: "/p", anchor: "assurance emprunteur", passage: "Voir assurance emprunteur, puis assurance emprunteur ensuite." });
    expect(out).toBe('<p>Voir <a href="/x">assurance emprunteur</a>, puis <a href="/p">assurance emprunteur</a> ensuite.</p>');
  });

  it("retrouve la phrase par son texte quand les positions ont bougé, et gère espaces compressés et retours à la ligne", () => {
    const html = "<h2>Titre</h2>\n<p>Premier\n  paragraphe.</p>\n<p>Comparez l'assurance\n emprunteur dès maintenant.</p>";
    const out = insertLinkInHtml(html, { ...base, blockIndex: 99, anchorOffset: 0 });
    expect(out).toContain('<a href="https://exemple.fr/p">assurance\n emprunteur</a>');
  });

  it("choisit le bloc indiqué quand le passage apparaît deux fois", () => {
    const html = "<p>Comparez l'assurance emprunteur dès maintenant.</p><p>Comparez l'assurance emprunteur dès maintenant.</p>";
    const out = insertLinkInHtml(html, { ...base, blockIndex: 1 });
    expect(out?.indexOf("<a ")).toBeGreaterThan(html.indexOf("</p>"));
  });

  it("ignore script et style, échappe l'adresse", () => {
    const html = '<style>p{content:"assurance emprunteur"}</style><p>Comparez l\'assurance emprunteur dès maintenant.</p>';
    const out = insertLinkInHtml(html, { ...base, url: 'https://exemple.fr/p"x' });
    expect(out).toContain('<a href="https://exemple.fr/p&quot;x">assurance emprunteur</a>');
    expect(out?.startsWith("<style>")).toBe(true);
  });

  it("fonctionne sur un texte brut sans balise", () => {
    expect(insertLinkInHtml("Comparez l'assurance emprunteur dès maintenant.", base)).toBe(
      'Comparez l\'<a href="https://exemple.fr/p">assurance emprunteur</a> dès maintenant.',
    );
  });
});

describe("suggestIncomingLinks", () => {
  const ARTICLE_DOC = doc("<p>Texte.</p>", { title: "Assurance emprunteur : le guide complet", keyword: "assurance emprunteur" });

  it("propose les pages qui parlent du même sujet, avec ancre et raison", () => {
    const pages = [
      page("/credit", { title: "Crédit immobilier : mode d'emploi", h1: "Crédit immobilier", inlinks: 40, keywords: ["assurance emprunteur"] }),
      page("/pret", { title: "Choisir son assurance emprunteur", h1: "Choisir son assurance emprunteur", inlinks: 3 }),
      page("/cuisine", { title: "Recette de cuisine" }),
    ];
    const out = suggestIncomingLinks(pages, ARTICLE_DOC);
    expect(out.map((s) => s.url)).toEqual(["https://exemple.fr/pret", "https://exemple.fr/credit"]);
    expect(out[0]).toMatchObject({ reasonCode: "title", reason: "Titre proche du sujet de l'article.", anchor: "assurance emprunteur" });
    expect(out[1]).toMatchObject({ reasonCode: "keyword", reason: "Traite du même sujet (mot-clé suivi de la page)." });
    expect(out[1]!.anchor).toBe("Assurance emprunteur : le guide complet");
    expect(out[0]!.anchorAlternatives).toEqual(["assurance emprunteur", "Assurance emprunteur : le guide complet", "en savoir plus sur assurance emprunteur"]);
  });

  it("applique les mêmes exclusions et n'invente pas de lien depuis la page du document", () => {
    const pages = [
      page("/a", { title: "Assurance emprunteur", statusCode: 404 }),
      page("/b", { title: "Assurance emprunteur", statusCode: 302 }),
      page("/c", { title: "Assurance emprunteur", indexable: false }),
      page("/d", { title: "Assurance emprunteur", blockedByRobots: true }),
      page("/guide", { title: "Assurance emprunteur" }),
    ];
    expect(suggestIncomingLinks(pages, { ...ARTICLE_DOC, sourceUrl: "https://exemple.fr/guide" })).toEqual([]);
    expect(suggestIncomingLinks(pages, ARTICLE_DOC).map((s) => s.url)).toEqual(["https://exemple.fr/guide"]);
  });

  it("borne à 10, sans mot-clé ni titre : rien", () => {
    const pages = Array.from({ length: 14 }, (_, i) => page(`/p${i}`, { title: `Assurance emprunteur ${i}` }));
    expect(suggestIncomingLinks(pages, ARTICLE_DOC)).toHaveLength(10);
    expect(suggestIncomingLinks(pages, doc("", { title: "", keyword: "" }))).toEqual([]);
  });
});

describe("planInternalLinks : état sans page", () => {
  it("un index vide donne des listes vides", () => {
    expect(planInternalLinks([], doc(ARTICLE))).toEqual({ outgoing: [], incoming: [], knownUrls: [], alreadyLinkedUrls: [] });
  });
});

describe("performance", () => {
  it("2 000 pages et un texte de 150 paragraphes : moins de deux secondes", () => {
    const pages = Array.from({ length: 2000 }, (_, i) => page(`/p${i}`, { title: `Sujet numéro${i} assurance emprunteur ${i % 7}`, inlinks: i % 50, metaDescription: "Une description de la page assez longue pour peser un peu." }));
    const html = Array.from({ length: 150 }, (_, i) => `<p>Paragraphe ${i} : comparez l'assurance emprunteur et le sujet numéro${i}. Une autre phrase sur le prêt immobilier et la banque.</p>`).join("");
    const begin = performance.now();
    const plan = planInternalLinks(pages, doc(html));
    expect(performance.now() - begin).toBeLessThan(2000);
    expect(plan.outgoing.length).toBeLessThanOrEqual(MAX_LINK_SUGGESTIONS);
    expect(plan.knownUrls).toHaveLength(2000);
  });
});

describe("passages interdits (titres) et ancres sans sens", () => {
  const LOYERS = page("/loyers-abidjan", { title: "Prix des loyers à Abidjan en 2026", h1: "Loyers à Abidjan", keywords: ["prix des loyers"] });
  const TITLE = "Prix des loyers à Abidjan en 2026 : le guide par quartier";
  const run = (html: string, extra: Partial<LinkDocument> = {}) =>
    suggestOutgoingLinks([LOYERS], doc(html, { title: "Guide immobilier", keyword: "investir", ...extra }));

  it("un paragraphe normal reste proposé avec une ancre porteuse de sens", () => {
    const out = run("<h1>Guide</h1><p>Comparez le prix des loyers avant de signer un bail.</p>");
    expect(out).toHaveLength(1);
    expect(out[0]!.anchor.toLowerCase()).toContain("loyers");
  });
  it("jamais de passage dans un titre HTML (h1 à h6)", () => {
    for (const tag of ["h1", "h2", "h3", "h4", "h5", "h6"]) {
      expect(run(`<${tag}>${TITLE}</${tag}><p>Texte sans rapport.</p>`)).toEqual([]);
    }
  });
  it("jamais de passage dans une ligne Markdown de titre", () => {
    expect(run(`# ${TITLE}

Texte sans rapport.`)).toEqual([]);
    expect(run(`### Prix des loyers à Abidjan en 2026

Texte sans rapport.`)).toEqual([]);
  });
  it("jamais de passage qui reprend le titre du document, même absent du titre HTML", () => {
    expect(run(`<p>${TITLE}</p><p>Texte sans rapport.</p>`, { title: TITLE })).toEqual([]);
  });
  it("le cas du H1 « Abidjan en 2026 » n'est plus proposé", () => {
    const html = `<h1>${TITLE}</h1><p>Texte sans rapport.</p>`;
    expect(run(html, { title: TITLE }).map((s) => s.anchor)).not.toContain("Abidjan en 2026");
  });
  it("isMeaningfulAnchor : nom propre isolé accepté s'il est tout le mot-clé ou le titre de la cible, majuscule de début de phrase ignorée", () => {
    expect(isMeaningfulAnchor("Cocody", { target: { title: "Cocody", keywords: ["cocody"] } })).toBe(true);
    expect(isMeaningfulAnchor("Le Plateau", { target: { title: "Le Plateau", keywords: [] } })).toBe(true);
    expect(isMeaningfulAnchor("Plateau", { target: { title: "Le Plateau" } })).toBe(true);
    expect(isMeaningfulAnchor("Cocody", { target: { title: "Immobilier à Yopougon", keywords: ["loyer"] } })).toBe(false);
    expect(isMeaningfulAnchor("Syndic", { atSentenceStart: true })).toBe(true);
    expect(isMeaningfulAnchor("Syndic")).toBe(false);
    expect(isMeaningfulAnchor("WordPress")).toBe(true);
    expect(isMeaningfulAnchor("Abidjan en 2026", { atSentenceStart: true, target: { title: "Immobilier" } })).toBe(false);
    expect(isMeaningfulAnchor("de la", { atSentenceStart: true })).toBe(false);
    expect(isMeaningfulAnchor("2026", { atSentenceStart: true })).toBe(false);
  });

  it("suggestOutgoingLinks : « Cocody » en début de phrase est proposé vers la page Cocody", () => {
    const pages = [page("/quartiers/cocody", { title: "Cocody", h1: "Cocody", keywords: ["cocody"] })];
    const html = "<p>Cocody reste le quartier le plus demandé par les familles qui cherchent un logement.</p>";
    const out = suggestOutgoingLinks(pages, doc(html, { title: "Marché du logement", keyword: "logement" }));
    expect(out.map((o) => o.anchor)).toEqual(["Cocody"]);
  });

  it("suggestOutgoingLinks : « Le Plateau » accepté vers une page au titre « Le Plateau »", () => {
    const pages = [page("/quartiers/plateau", { title: "Le Plateau", h1: "Le Plateau", keywords: ["le plateau"] })];
    const html = "<p>Les bureaux se concentrent dans Le Plateau, au centre des affaires.</p>";
    const out = suggestOutgoingLinks(pages, doc(html, { title: "Marché du logement", keyword: "logement" }));
    expect(out.map((o) => o.anchor)).toEqual(["Plateau"]);
  });

  it("isMeaningfulAnchor : refuse lieu + année, nombres, mots outils ; accepte une expression porteuse de sens", () => {
    expect(isMeaningfulAnchor("Abidjan en 2026")).toBe(false);
    expect(isMeaningfulAnchor("en 2026")).toBe(false);
    expect(isMeaningfulAnchor("2026")).toBe(false);
    expect(isMeaningfulAnchor("de la")).toBe(false);
    expect(isMeaningfulAnchor("à Abidjan")).toBe(false);
    expect(isMeaningfulAnchor("prix des loyers")).toBe(true);
    expect(isMeaningfulAnchor("Prix des loyers")).toBe(true);
    expect(isMeaningfulAnchor("loyers à Abidjan")).toBe(true);
    expect(isMeaningfulAnchor("Gestion Locative")).toBe(true);
  });
});

describe("ancres faites seulement de noms propres (lot 15)", () => {
  const ECOLE = { title: "Logiciel de gestion scolaire en Côte d'Ivoire", h1: "Logiciel de gestion scolaire", keywords: ["gestion scolaire"] };

  it("isMeaningfulAnchor : « Côte d'Ivoire » vers un titre qui finit par ce lieu est refusée (2 mots sur 5)", () => {
    expect(isMeaningfulAnchor("Côte d'Ivoire", { target: { title: ECOLE.title } })).toBe(false);
    expect(isMeaningfulAnchor("Côte d'Ivoire", { target: ECOLE })).toBe(false);
  });
  it("isMeaningfulAnchor : « Search Console » vers « Guide Search Console » est acceptée (2 mots sur 3)", () => {
    expect(isMeaningfulAnchor("Search Console", { target: { title: "Guide Search Console" } })).toBe(true);
  });
  it("isMeaningfulAnchor : « Burkina Faso » vers « Tarifs au Burkina Faso » est acceptée (2 mots sur 3)", () => {
    expect(isMeaningfulAnchor("Burkina Faso", { target: { title: "Tarifs au Burkina Faso" } })).toBe(true);
  });
  it("isMeaningfulAnchor : « Côte d'Ivoire » est acceptée si c'est tout un mot-clé suivi ou tout le titre de la page (exception named)", () => {
    expect(isMeaningfulAnchor("Côte d'Ivoire", { target: { title: "Immobilier", keywords: ["côte d'ivoire"] } })).toBe(true);
    expect(isMeaningfulAnchor("Côte d'Ivoire", { target: { title: "Côte d'Ivoire" } })).toBe(true);
    expect(isMeaningfulAnchor("Côte d'Ivoire", { target: { title: "Logiciel scolaire | Côte d'Ivoire" } })).toBe(true);
  });
  it("isMeaningfulAnchor : une ancre mixte reste acceptée", () => {
    expect(isMeaningfulAnchor("gestion scolaire en Côte d'Ivoire", { target: ECOLE })).toBe(true);
    expect(isMeaningfulAnchor("logiciel EcoleDigitale", { target: ECOLE })).toBe(true);
  });
  it("isMeaningfulAnchor : avec élision (« l'Afrique de l'Ouest ») la règle s'applique sur les mots porteurs", () => {
    expect(isMeaningfulAnchor("l'Afrique de l'Ouest", { target: { title: "Logiciel de gestion scolaire en Afrique de l'Ouest" } })).toBe(false);
    expect(isMeaningfulAnchor("l'Afrique de l'Ouest", { target: { title: "Afrique de l'Ouest" } })).toBe(true);
  });
  it("isMeaningfulAnchor : un nom propre isolé et le début de phrase gardent leur logique", () => {
    expect(isMeaningfulAnchor("Abidjan", { target: ECOLE })).toBe(false);
    expect(isMeaningfulAnchor("Cocody", { target: { title: "Cocody" } })).toBe(true);
    expect(isMeaningfulAnchor("Logiciel", { atSentenceStart: true, target: ECOLE })).toBe(true);
    expect(isMeaningfulAnchor("Gestion Locative")).toBe(true);
  });

  it("isMeaningfulAnchor : début de phrase, le premier mot porteur est ambigu", () => {
    expect(isMeaningfulAnchor("Côte d'Ivoire", { atSentenceStart: true, target: ECOLE })).toBe(false);
    expect(isMeaningfulAnchor("Gestion scolaire", { atSentenceStart: true, target: ECOLE })).toBe(true);
    expect(isMeaningfulAnchor("Search Console", { atSentenceStart: true, target: { title: "Guide Search Console" } })).toBe(true);
  });
  it("suggestOutgoingLinks : une phrase qui commence par « Côte d'Ivoire » sans autre variante ne propose pas l'ancre", () => {
    const pages = [page("/logiciel-scolaire", { title: ECOLE.title, h1: ECOLE.h1, keywords: [] })];
    const html = "<p>Côte d'Ivoire : les écoles grandissent vite.</p>";
    const out = suggestOutgoingLinks(pages, doc(html, { title: "Guide des écoles", keyword: "école privée" }));
    expect(out.map((o) => o.anchor)).not.toContain("Côte d'Ivoire");
  });
  it("suggestOutgoingLinks : l'ancre « Côte d'Ivoire » est écartée au profit de « gestion scolaire » de la même page", () => {
    const pages = [page("/logiciel-scolaire", { title: ECOLE.title, h1: ECOLE.h1, keywords: [] })];
    const html = "<p>Les directeurs en Côte d'Ivoire choisissent leur outil de gestion scolaire avec soin.</p>";
    const out = suggestOutgoingLinks(pages, doc(html, { title: "Guide des écoles", keyword: "école privée" }));
    expect(out).toHaveLength(1);
    expect(out[0]!.anchor).not.toBe("Côte d'Ivoire");
    expect(out[0]!.anchor.toLowerCase()).toContain("gestion scolaire");
  });
  it("suggestOutgoingLinks : sans autre variante dans le texte, « Côte d'Ivoire » seul n'est pas proposé", () => {
    const pages = [page("/logiciel-scolaire", { title: ECOLE.title, h1: ECOLE.h1, keywords: [] })];
    const html = "<p>Les écoles de Côte d'Ivoire grandissent vite.</p>";
    const out = suggestOutgoingLinks(pages, doc(html, { title: "Guide des écoles", keyword: "école privée" }));
    expect(out.map((o) => o.anchor)).not.toContain("Côte d'Ivoire");
  });
});

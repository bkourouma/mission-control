import { describe, expect, it } from "vitest";
import { KEYWORD_DENSITY, SEO_CHECK_IDS, SEO_CHECK_LABELS, countWords } from "../types";
import type { BriefTerm, ContentBrief, SeoCheckId } from "../types";
import type { BlockKind, ParsedDocument, ParsedImage, ParsedLink } from "./model";
import { isInternalLink, normalizeDomain, scoreSeo } from "./seo";
import type { SeoInput } from "./seo";
import { contentLemmas } from "./text";

const KEYWORD = "assurance voyage";
const GOOD_TITLE = "Assurance voyage : comment bien choisir sa couverture";

/* ----------------------------- aides de test ----------------------------- */

type BlockSpec = [BlockKind, string];

function makeDoc(specs: BlockSpec[], images: ParsedImage[] = [], links: ParsedLink[] = []): ParsedDocument {
  let position = 0;
  const blocks = specs.map(([kind, text], index) => {
    const start = position;
    position += text.length + 1;
    const level = /^h[1-6]$/.test(kind) ? Number(kind.slice(1)) : null;
    return { index, kind, level, text, start, end: start + text.length };
  });
  return { format: "html", blocks, text: specs.map(([, text]) => text).join("\n"), images, links };
}

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n/).filter((part) => part.trim() !== "");
}

function briefOf(overrides: Partial<ContentBrief> = {}, terms: BriefTerm[] = []): ContentBrief {
  return {
    keyword: KEYWORD,
    wordCount: { min: 100, target: 150, max: 500 },
    terms,
    questions: [],
    outline: [],
    readability: { index: 60, level: "fairly_easy" },
    topics: [],
    tone: "neutral",
    sources: [],
    ...overrides,
  } as ContentBrief;
}

function inputOf(doc: ParsedDocument, extra: Partial<SeoInput> = {}): SeoInput {
  return {
    doc,
    keyword: KEYWORD,
    brief: briefOf(),
    wordCount: countWords(doc.text),
    sentenceLemmas: sentencesOf(doc.text).map((sentence) => contentLemmas(sentence)),
    ...extra,
  };
}

const POOL = ["la", "plage", "reste", "calme", "pendant", "les", "matins", "de", "printemps", "sur", "côte"];

/** `count` mots neutres, en phrases de dix mots. */
function filler(count: number): string {
  const sentences: string[] = [];
  let remaining = count;
  let cursor = 0;
  while (remaining > 0) {
    const size = Math.min(10, remaining);
    const words: string[] = [];
    for (let i = 0; i < size; i++) words.push(POOL[cursor++ % POOL.length] as string);
    const first = words[0] as string;
    words[0] = first.charAt(0).toUpperCase() + first.slice(1);
    sentences.push(`${words.join(" ")}.`);
    remaining -= size;
  }
  return sentences.join(" ");
}

/** Texte de `total` mots contenant `occurrences` fois le mot-clé (phrases de 6 mots). */
function bodyWith(total: number, occurrences: number): string {
  const sentence = "Souscrivez votre assurance voyage dès aujourd'hui.";
  const used = occurrences * countWords(sentence);
  return [...Array.from({ length: occurrences }, () => sentence), filler(total - used)].filter(Boolean).join(" ");
}

function check(result: ReturnType<typeof scoreSeo>, id: SeoCheckId) {
  const found = result.score.checks.find((item) => item.id === id);
  if (!found) throw new Error(`contrôle absent : ${id}`);
  return found;
}

const INTRO =
  "Partir à l'étranger sans filet est risqué : une assurance voyage prend en charge les frais médicaux, le rapatriement " +
  "et les annulations imprévues. Avant de réserver, comparez les garanties proposées, les plafonds de remboursement et " +
  "les exclusions. Cet article vous aide à choisir une couverture adaptée à votre destination.";

function wellOptimised(): SeoInput {
  const doc = makeDoc(
    [
      ["h1", GOOD_TITLE],
      ["p", INTRO],
      ["h2", "Que couvre une assurance voyage ?"],
      ["p", `${filler(100)} Une assurance voyage rembourse aussi les bagages perdus. ${filler(100)}`],
      ["h2", "Comparer les garanties"],
      ["p", filler(60)],
    ],
    [{ src: "/carte.png", alt: "Carte des pays couverts" }],
    [
      { href: "/guides/visa", text: "visa" },
      { href: "https://www.exemple.fr/blog/sante", text: "santé" },
      { href: "https://www.service-public.fr", text: "officiel" },
    ],
  );
  return inputOf(doc, {
    siteDomain: "exemple.fr",
    brief: briefOf({}, [
      { term: "rapatriement", weight: 0.9, occurrences: 1 },
      { term: "frais médicaux", weight: 0.8, occurrences: 1 },
      { term: "garanties", weight: 0.5, occurrences: 1 },
    ]),
  });
}

/* --------------------------------- tests --------------------------------- */

describe("scoreSeo : document bien optimisé", () => {
  const result = scoreSeo(wellOptimised());

  it("réussit les dix contrôles", () => {
    for (const item of result.score.checks) expect(item.status, item.id).toBe("pass");
    expect(result.score.score).toBe(100);
  });

  it("marque tous les contrôles applicables", () => {
    for (const id of SEO_CHECK_IDS) expect(result.applicable[id], id).toBe(true);
  });

  it("compte liens et images", () => {
    expect(result.internalLinks).toBe(2);
    expect(result.externalLinks).toBe(1);
    expect(result.imagesMissingAlt).toBe(0);
  });

  it("compte les occurrences du mot-clé", () => {
    expect(result.keywordOccurrences).toBeGreaterThanOrEqual(3);
  });

  it("garde l'ordre des dix contrôles du contrat", () => {
    expect(result.score.checks.map((item) => item.id)).toEqual([...SEO_CHECK_IDS]);
    for (const item of result.score.checks) expect(item.label).toBe(SEO_CHECK_LABELS[item.id]);
  });

  it("rédige un conseil non vide pour chaque contrôle", () => {
    for (const item of result.score.checks) expect(item.detail.length).toBeGreaterThan(10);
  });
});

describe("scoreSeo : document vide ou sans titre", () => {
  it("note 0 pour un document vide", () => {
    const result = scoreSeo(inputOf(makeDoc([])));
    expect(result.score.score).toBe(0);
    expect(result.keywordOccurrences).toBe(0);
    expect(result.keywordDensity).toBe(0);
    expect(check(result, "length_in_range").status).toBe("fail");
    expect(check(result, "title_present").status).toBe("fail");
    expect(check(result, "keyword_in_intro").detail.startsWith("Sans objet : ")).toBe(true);
  });

  it("note 0 pour un document vide sans mot-clé", () => {
    expect(scoreSeo(inputOf(makeDoc([]), { keyword: "" })).score.score).toBe(0);
  });

  it("échoue sur le titre quand il n'y en a pas", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", INTRO]])));
    expect(check(result, "title_present").status).toBe("fail");
    expect(check(result, "keyword_in_title").status).toBe("fail");
    expect(result.applicable.title_length).toBe(false);
    expect(check(result, "title_length").detail.startsWith("Sans objet : ")).toBe(true);
  });

  it("utilise le titre fourni à défaut de h1", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", INTRO]]), { title: GOOD_TITLE }));
    expect(check(result, "title_present").status).toBe("pass");
    expect(check(result, "keyword_in_title").status).toBe("pass");
  });

  it("préfère le titre fourni au h1 pour sa longueur", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", INTRO]]);
    const result = scoreSeo(inputOf(doc, { title: "Voyage" }));
    expect(check(result, "title_length").status).toBe("warn");
  });

  it("accepte le mot-clé du h1 même si le titre fourni ne l'a pas", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", INTRO]]);
    const result = scoreSeo(inputOf(doc, { title: "Bien choisir sa couverture santé à l'étranger" }));
    expect(check(result, "keyword_in_title").status).toBe("pass");
  });

  it("traite un titre blanc comme absent", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", INTRO]]), { title: "   " }));
    expect(check(result, "title_present").status).toBe("fail");
  });
});

describe("scoreSeo : mot-clé", () => {
  it("échoue ou avertit partout quand le mot-clé est absent du texte", () => {
    const doc = makeDoc([
      ["h1", "Choisir sa couverture santé à l'étranger"],
      ["p", filler(120)],
      ["h2", "Les garanties essentielles"],
      ["p", filler(60)],
    ]);
    const result = scoreSeo(inputOf(doc));
    expect(check(result, "keyword_in_title").status).toBe("fail");
    expect(check(result, "keyword_in_intro").status).toBe("warn");
    expect(check(result, "keyword_in_h2").status).toBe("warn");
    expect(check(result, "keyword_stuffing").status).toBe("pass");
    expect(result.keywordOccurrences).toBe(0);
  });

  it("déclare sans objet les contrôles du mot-clé sans mot-clé", () => {
    const result = scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", INTRO]]), { keyword: "" }));
    for (const id of ["keyword_in_title", "keyword_in_intro", "keyword_in_h2", "keyword_stuffing"] as const) {
      expect(result.applicable[id], id).toBe(false);
      expect(check(result, id).status).toBe("pass");
      expect(check(result, id).detail.startsWith("Sans objet : ")).toBe(true);
    }
  });

  it("reconnaît le mot-clé au pluriel et sans accent", () => {
    const doc = makeDoc([
      ["h1", "Les assurances voyages : le guide"],
      ["p", "Les assurances voyages protègent les vacanciers contre les imprévus médicaux."],
    ]);
    const result = scoreSeo(inputOf(doc));
    expect(check(result, "keyword_in_title").status).toBe("pass");
    expect(check(result, "keyword_in_intro").status).toBe("pass");
    expect(result.keywordOccurrences).toBe(2); // titre + paragraphe
  });

  it("reconnaît les majuscules et les accents du mot-clé", () => {
    const doc = makeDoc([["h1", "ASSURANCE VOYAGE"], ["p", "Une Assurance Voyage utile."]]);
    const result = scoreSeo(inputOf(doc, { keyword: "Assurance Voyagé" }));
    expect(check(result, "keyword_in_title").status).toBe("pass");
  });

  it("accepte les mots du mot-clé non contigus en le signalant", () => {
    const doc = makeDoc([["h1", "Voyage et assurance : mode d'emploi pour bien partir"], ["p", INTRO]]);
    const item = check(scoreSeo(inputOf(doc)), "keyword_in_title");
    expect(item.status).toBe("pass");
    expect(item.detail).toContain("pas côte à côte");
  });

  it("accepte la formulation « assurance de voyage » comme exacte", () => {
    const doc = makeDoc([["h1", "Une assurance de voyage pour toute la famille"], ["p", INTRO]]);
    expect(check(scoreSeo(inputOf(doc)), "keyword_in_title").detail).not.toContain("côte à côte");
  });

  it("valide un h3 seul", () => {
    const doc = makeDoc([
      ["h1", GOOD_TITLE],
      ["p", INTRO],
      ["h2", "Les garanties"],
      ["h3", "Pourquoi une assurance voyage ?"],
      ["p", filler(30)],
    ]);
    expect(check(scoreSeo(inputOf(doc)), "keyword_in_h2").status).toBe("pass");
  });

  it("avertit quand il y a des h2 sans le mot-clé", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", INTRO], ["h2", "Les garanties"], ["p", filler(30)]]);
    const item = check(scoreSeo(inputOf(doc)), "keyword_in_h2");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("Aucun intertitre");
  });

  it("avertit et conseille d'ajouter un h2 quand il n'y en a aucun", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", INTRO]]);
    const item = check(scoreSeo(inputOf(doc)), "keyword_in_h2");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("aucun intertitre H2");
  });

  it("limite l'introduction aux 100 premiers mots hors titres", () => {
    const late = makeDoc([["h1", GOOD_TITLE], ["p", filler(100)], ["p", "Pensez à une assurance voyage."]]);
    expect(check(scoreSeo(inputOf(late)), "keyword_in_intro").status).toBe("warn");
    const early = makeDoc([["h1", GOOD_TITLE], ["p", filler(95)], ["p", "Pensez à une assurance voyage."]]);
    expect(check(scoreSeo(inputOf(early)), "keyword_in_intro").status).toBe("pass");
  });

  it("ignore le mot-clé des titres pour l'introduction", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["h2", "Assurance voyage"], ["p", filler(40)]]);
    expect(check(scoreSeo(inputOf(doc)), "keyword_in_intro").status).toBe("warn");
  });
});

describe("scoreSeo : densité et bourrage", () => {
  it("passe sous le seuil d'avertissement", () => {
    const doc = makeDoc([["p", bodyWith(200, 2)]]);
    const result = scoreSeo(inputOf(doc));
    expect(result.keywordDensity).toBe(2);
    expect(check(result, "keyword_stuffing").status).toBe("pass");
  });

  it("avertit à 3 % de densité", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", bodyWith(200, 3)]])));
    expect(result.keywordOccurrences).toBe(3);
    expect(result.keywordDensity).toBe(3);
    const item = check(result, "keyword_stuffing");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("3,0 %");
    expect(item.detail).toContain("3 occurrences");
  });

  it("échoue à 5 % de densité", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", bodyWith(200, 5)]])));
    expect(result.keywordDensity).toBe(5);
    const item = check(result, "keyword_stuffing");
    expect(item.status).toBe("fail");
    expect(item.detail).toContain("5,0 %");
  });

  it("respecte les seuils du contrat", () => {
    expect(KEYWORD_DENSITY.warn).toBe(2.5);
    expect(KEYWORD_DENSITY.fail).toBe(4);
    // 4 occurrences sur 200 mots = 4 % : pas strictement supérieur à 4, donc avertissement.
    expect(check(scoreSeo(inputOf(makeDoc([["p", bodyWith(200, 4)]]))), "keyword_stuffing").status).toBe("warn");
  });

  it("est sans objet sous 100 mots", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", bodyWith(60, 5)]])));
    expect(result.applicable.keyword_stuffing).toBe(false);
    expect(check(result, "keyword_stuffing").detail.startsWith("Sans objet : ")).toBe(true);
    expect(result.keywordOccurrences).toBe(5);
  });

  it("calcule la densité avec le nombre de mots du mot-clé", () => {
    const result = scoreSeo(inputOf(makeDoc([["p", bodyWith(100, 1)]]), { keyword: "voyage" }));
    expect(result.keywordDensity).toBe(1);
  });

  it("renvoie une densité nulle sans mot", () => {
    expect(scoreSeo(inputOf(makeDoc([]))).keywordDensity).toBe(0);
  });
});

describe("scoreSeo : longueur du titre", () => {
  const run = (title: string) => check(scoreSeo(inputOf(makeDoc([["p", INTRO]]), { title })), "title_length");

  it("avertit pour un titre trop court", () => {
    const item = run("Assurance voyage");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("16 caractères");
    expect(item.detail).toContain("30 à 60 caractères");
  });

  it("valide un titre dans la fourchette", () => {
    expect(run(GOOD_TITLE).status).toBe("pass");
  });

  it("avertit pour un titre trop long", () => {
    const item = run("Assurance voyage : le guide complet pour comparer toutes les garanties et choisir la meilleure offre");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("Raccourcissez");
  });
});

describe("scoreSeo : images", () => {
  const withImages = (images: ParsedImage[]) =>
    scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", INTRO]], images)));

  it("est sans objet sans image", () => {
    const result = withImages([]);
    expect(result.applicable.image_alts).toBe(false);
    expect(check(result, "image_alts").detail.startsWith("Sans objet : ")).toBe(true);
  });

  it("passe quand toutes ont un alt", () => {
    const result = withImages([
      { src: "a.jpg", alt: "Un voyageur à l'aéroport" },
      { src: "b.jpg", alt: "Un contrat d'assurance" },
    ]);
    expect(check(result, "image_alts").status).toBe("pass");
    expect(result.imagesMissingAlt).toBe(0);
  });

  it("avertit quand une sur trois n'a pas d'alt", () => {
    const result = withImages([
      { src: "a.jpg", alt: "Un voyageur" },
      { src: "b.jpg", alt: "Une valise" },
      { src: "c.jpg", alt: null },
    ]);
    expect(result.imagesMissingAlt).toBe(1);
    expect(check(result, "image_alts").status).toBe("warn");
  });

  it("échoue quand la moitié n'a pas d'alt", () => {
    const result = withImages([
      { src: "a.jpg", alt: "Un voyageur" },
      { src: "b.jpg", alt: "  " },
    ]);
    expect(check(result, "image_alts").status).toBe("fail");
  });

  it("échoue quand aucune n'a d'alt (absent ou vide)", () => {
    const result = withImages([
      { src: "a.jpg", alt: null },
      { src: "b.jpg", alt: "" },
      { src: "c.jpg", alt: null },
    ]);
    expect(result.imagesMissingAlt).toBe(3);
    expect(check(result, "image_alts").status).toBe("fail");
  });
});

describe("isInternalLink", () => {
  it("reconnaît les liens relatifs", () => {
    for (const href of ["/guide", "./guide", "../guide", "?page=2", "guide.html", "/"]) {
      expect(isInternalLink(href, "exemple.fr"), href).toBe(true);
      expect(isInternalLink(href), href).toBe(true);
    }
  });

  it("reconnaît le domaine du site, ses sous-domaines et www", () => {
    expect(isInternalLink("https://exemple.fr/page", "exemple.fr")).toBe(true);
    expect(isInternalLink("https://www.exemple.fr/page", "exemple.fr")).toBe(true);
    expect(isInternalLink("http://BLOG.Exemple.fr/page", "exemple.fr")).toBe(true);
    expect(isInternalLink("https://exemple.fr:8443/page", "exemple.fr")).toBe(true);
  });

  it("rejette un autre domaine, même ressemblant", () => {
    expect(isInternalLink("https://autre.fr/page", "exemple.fr")).toBe(false);
    expect(isInternalLink("https://monexemple.fr/page", "exemple.fr")).toBe(false);
    expect(isInternalLink("https://exemple.fr.evil.com/", "exemple.fr")).toBe(false);
  });

  it("ignore ancres, mailto, tel, javascript et sms", () => {
    for (const href of ["#section", "mailto:a@exemple.fr", "tel:+33102030405", "javascript:void(0)", "sms:+33102030405", ""]) {
      expect(isInternalLink(href, "exemple.fr"), href).toBe(false);
    }
  });

  it("accepte un siteDomain donné sous forme d'URL", () => {
    expect(isInternalLink("https://exemple.fr/x", "https://www.Exemple.fr/accueil")).toBe(true);
  });

  it("sans siteDomain, un lien absolu n'est pas interne", () => {
    expect(isInternalLink("https://exemple.fr/x")).toBe(false);
  });
});

describe("scoreSeo : liens internes", () => {
  const run = (links: ParsedLink[], body: string, siteDomain?: string) =>
    scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", body]], [], links), { siteDomain }));
  const link = (href: string): ParsedLink => ({ href, text: "lien" });

  it("attend un lien interne sous 300 mots", () => {
    const body = bodyWith(150, 2);
    expect(check(run([link("/guide")], body), "internal_links").status).toBe("pass");
    expect(check(run([], body), "internal_links").status).toBe("fail");
  });

  it("attend deux liens internes à partir de 300 mots", () => {
    const body = bodyWith(320, 3);
    expect(check(run([link("/a")], body), "internal_links").status).toBe("warn");
    expect(check(run([link("/a"), link("/b")], body), "internal_links").status).toBe("pass");
    expect(check(run([], body), "internal_links").status).toBe("fail");
  });

  it("compte les liens absolus au domaine du site", () => {
    const result = run(
      [link("https://exemple.fr/a"), link("https://www.exemple.fr/b"), link("https://blog.exemple.fr/c"), link("https://autre.fr")],
      bodyWith(320, 3),
      "exemple.fr",
    );
    expect(result.internalLinks).toBe(3);
    expect(result.externalLinks).toBe(1);
  });

  it("ne compte ni les mailto ni les ancres", () => {
    const result = run([link("mailto:contact@exemple.fr"), link("#haut"), link("tel:0102030405")], bodyWith(150, 2), "exemple.fr");
    expect(result.internalLinks).toBe(0);
    expect(result.externalLinks).toBe(0);
  });

  it("accepte un siteDomain en URL complète", () => {
    const result = run([link("https://www.exemple.fr/a")], bodyWith(150, 2), "https://exemple.fr:8080/accueil");
    expect(result.internalLinks).toBe(1);
  });

  it("sans siteDomain, seuls les relatifs comptent et le conseil le dit", () => {
    const result = run([link("https://exemple.fr/a")], bodyWith(320, 3));
    expect(result.internalLinks).toBe(0);
    expect(result.externalLinks).toBe(1);
    expect(check(result, "internal_links").detail).toContain("seuls les liens relatifs");
  });
});

describe("scoreSeo : liens internes et pages connues de l'audit", () => {
  const KNOWN = ["https://exemple.fr/guide", "https://exemple.fr/prix/", "https://exemple.fr/blog/assurance"];
  const link = (href: string): ParsedLink => ({ href, text: "lien" });
  const run = (links: ParsedLink[], body: string, known: readonly string[] | undefined, siteDomain: string | undefined = "exemple.fr") =>
    scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", body]], [], links), { siteDomain, knownInternalUrls: known }));

  it("sans le champ, ou avec une liste vide : comportement historique", () => {
    const body = bodyWith(150, 2);
    for (const known of [undefined, []]) {
      const result = run([link("/inconnue"), link("https://exemple.fr/x")], body, known);
      expect(result.internalLinks).toBe(2);
      expect(result.unknownInternalLinks).toEqual([]);
      expect(check(result, "internal_links").status).toBe("pass");
      expect(check(result, "internal_links").detail).not.toContain("Attention");
    }
  });

  it("un lien vers une page connue compte (protocole, www, barre finale, fragment, paramètres de suivi ignorés)", () => {
    const body = bodyWith(320, 3);
    const result = run(
      [link("/guide"), link("http://www.exemple.fr/prix"), link("https://exemple.fr/blog/assurance/?utm_source=lettre#haut")],
      body,
      KNOWN,
    );
    expect(result.internalLinks).toBe(3);
    expect(result.unknownInternalLinks).toEqual([]);
    expect(check(result, "internal_links").status).toBe("pass");
  });

  it("un lien interne vers une page inconnue n'est pas compté et est signalé en français", () => {
    const body = bodyWith(150, 2);
    const result = run([link("/page-fantome")], body, KNOWN);
    expect(result.internalLinks).toBe(0);
    expect(result.unknownInternalLinks).toEqual(["/page-fantome"]);
    const verdict = check(result, "internal_links");
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toContain("0 lien interne pour 1 attendu");
    expect(verdict.detail).toContain("Attention : 1 lien interne ne mène à aucune page indexable connue du dernier audit");
    expect(verdict.detail).toContain("« /page-fantome »");
  });

  it("liste tronquée : un lien interne absent de l'index compte comme interne normal et n'est pas signalé", () => {
    const body = bodyWith(150, 2);
    const result = scoreSeo(
      inputOf(makeDoc([["h1", GOOD_TITLE], ["p", body]], [], [link("/page-fantome"), link("/guide")]), {
        siteDomain: "exemple.fr",
        knownInternalUrls: KNOWN,
        knownInternalUrlsTruncated: true,
      }),
    );
    expect(result.internalLinks).toBe(2);
    expect(result.unknownInternalLinks).toEqual([]);
    expect(check(result, "internal_links").detail).not.toContain("Attention");
  });

  it("assez de pages connues mais un lien inconnu en plus : avertissement", () => {
    const body = bodyWith(150, 2);
    const result = run([link("/guide"), link("/inconnue-1"), link("/inconnue-2"), link("/inconnue-3"), link("/inconnue-4")], body, KNOWN);
    expect(result.internalLinks).toBe(1);
    const verdict = check(result, "internal_links");
    expect(verdict.status).toBe("warn");
    expect(verdict.detail).toContain("4 liens internes ne mènent à aucune page");
    expect(verdict.detail).toContain("et 1 autre");
  });

  it("les liens externes et les ancres ne sont pas touchés ; sans domaine, la première page connue sert de base aux liens relatifs", () => {
    const result = run([link("https://autre.fr/x"), link("#haut"), link("/guide")], bodyWith(150, 2), KNOWN, undefined);
    expect(result.externalLinks).toBe(1);
    expect(result.internalLinks).toBe(1);
    expect(result.unknownInternalLinks).toEqual([]);
  });
});

describe("scoreSeo : termes recommandés", () => {
  const terms = (list: string[]): BriefTerm[] =>
    list.map((term, i) => ({ term, weight: 1 - i * 0.05, occurrences: 2 }));
  const names = [
    "rapatriement", "frais médicaux", "annulation", "bagages", "franchise",
    "plafond", "exclusions", "hospitalisation", "visa", "devise",
  ];
  // Texte de départ sans aucun de ces termes ; on y ajoute seulement ceux demandés.
  const BASE = "Partir à l'étranger demande de la préparation. Comparez les offres avant de réserver votre séjour.";
  const run = (present: string[], list = names) => {
    const body = `${BASE} ${present.map((term) => `Pensez à ${term}.`).join(" ")}`;
    return scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", body]]), { brief: briefOf({}, terms(list)) }));
  };

  it("réussit à 60 % de termes présents", () => {
    const item = check(run(names.slice(0, 6)), "recommended_terms");
    expect(item.status).toBe("pass");
    expect(item.detail).toContain("6 termes recommandés sur 10 présents");
  });

  it("avertit à 40 % de termes présents", () => {
    const item = check(run(names.slice(0, 4)), "recommended_terms");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("4 termes recommandés sur 10 présents");
  });

  it("échoue à 10 % et liste au plus cinq manquants, les plus pondérés d'abord", () => {
    const item = check(run(["visa"]), "recommended_terms");
    expect(item.status).toBe("fail");
    expect(item.detail).toContain("1 terme recommandé sur 10 présent");
    expect(item.detail).toContain("« rapatriement »");
    expect(item.detail).toContain("« franchise »");
    expect(item.detail).not.toContain("« exclusions »");
    expect(item.detail).not.toContain("« visa »");
  });

  it("est sans objet sans terme dans le brief", () => {
    const result = run([], []);
    expect(result.applicable.recommended_terms).toBe(false);
    expect(result.termUsage).toEqual([]);
  });

  it("détaille l'usage de chaque terme dans l'ordre du brief", () => {
    const result = run(["rapatriement", "rapatriement"]);
    expect(result.termUsage.map((usage) => usage.term)).toEqual(names);
    expect(result.termUsage[0]).toEqual({ term: "rapatriement", occurrences: 2, target: 2, found: true });
    expect(result.termUsage[1]?.found).toBe(false);
  });

  it("reconnaît un terme au singulier ou au pluriel", () => {
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", "Les frais médicaux élevés et les bagages égarés sont couverts."]]);
    const result = scoreSeo(inputOf(doc, { brief: briefOf({}, terms(["frais médical", "bagage"])) }));
    expect(result.termUsage.every((usage) => usage.found)).toBe(true);
  });

  it("traite un terme sans mot exploitable comme absent", () => {
    expect(run([], ["!!!"]).termUsage[0]?.found).toBe(false);
  });
});

describe("scoreSeo : longueur par rapport au brief", () => {
  const brief = briefOf({ wordCount: { min: 200, target: 300, max: 400 } });
  const titleWords = countWords(GOOD_TITLE);
  /** Document dont le texte compte exactement `total` mots (titre compris). */
  const run = (total: number) =>
    scoreSeo(inputOf(makeDoc([["h1", GOOD_TITLE], ["p", filler(total - titleWords)]]), { brief }));

  it("passe dans la fourchette", () => {
    const item = check(run(300), "length_in_range");
    expect(item.status).toBe("pass");
    expect(item.detail).toContain("200 à 400 mots");
  });

  it("avertit sous le minimum et indique les mots manquants vers la cible", () => {
    const item = check(run(160), "length_in_range");
    expect(item.status).toBe("warn");
    expect(item.detail).toContain("160 mots");
    expect(item.detail).toContain("Il manque 140 mots");
  });

  it("échoue très en dessous du minimum", () => {
    expect(check(run(50), "length_in_range").status).toBe("fail");
  });

  it("avertit un peu au-dessus du maximum", () => {
    expect(check(run(480), "length_in_range").status).toBe("warn");
  });

  it("échoue très au-dessus du maximum", () => {
    expect(check(run(800), "length_in_range").status).toBe("fail");
  });

  it("couvre les bornes exactes", () => {
    expect(check(run(200), "length_in_range").status).toBe("pass");
    expect(check(run(400), "length_in_range").status).toBe("pass");
    expect(check(run(401), "length_in_range").status).toBe("warn");
    expect(check(run(520), "length_in_range").status).toBe("warn");
    expect(check(run(521), "length_in_range").status).toBe("fail");
    expect(check(run(140), "length_in_range").status).toBe("warn");
    expect(check(run(139), "length_in_range").status).toBe("fail");
  });
});

describe("scoreSeo : note", () => {
  it("calcule la note à la main sur un cas mixte", () => {
    // Applicables : 8 (termes et images sans objet).
    // pass : titre, h2, titre présent, bourrage, longueur = 5 ; warn : introduction, longueur du titre = 2 × 0,5 ;
    // fail : liens internes = 0. Total 6 / 8 = 75.
    const doc = makeDoc([
      ["h1", "Assurance voyage : le guide"],
      ["p", filler(240)],
      ["h2", "Choisir une assurance voyage"],
      ["p", `${filler(30)} Une assurance voyage rassure.`],
    ]);
    const result = scoreSeo(inputOf(doc));
    const statuses = Object.fromEntries(result.score.checks.map((item) => [item.id, item.status]));
    expect(statuses).toEqual({
      keyword_in_title: "pass",
      keyword_in_intro: "warn",
      keyword_in_h2: "pass",
      recommended_terms: "pass",
      title_present: "pass",
      title_length: "warn",
      image_alts: "pass",
      internal_links: "fail",
      keyword_stuffing: "pass",
      length_in_range: "pass",
    });
    expect(result.applicable.recommended_terms).toBe(false);
    expect(result.applicable.image_alts).toBe(false);
    expect(result.score.score).toBe(75);
  });

  it("arrondit la note à l'entier", () => {
    // 1 pass sur 3 applicables : 33 (arrondi de 33,33).
    const doc = makeDoc([["h1", GOOD_TITLE], ["p", INTRO]]);
    const result = scoreSeo(inputOf(doc, { keyword: "" }));
    expect(Number.isInteger(result.score.score)).toBe(true);
  });

  it("reste entre 0 et 100", () => {
    const result = scoreSeo(inputOf(makeDoc([["h1", "Court"], ["p", filler(40)]])));
    expect(result.score.score).toBeGreaterThanOrEqual(0);
    expect(result.score.score).toBeLessThanOrEqual(100);
  });
});

describe("normalizeDomain", () => {
  it("retire schéma, www, port et chemin, et met en minuscules", () => {
    expect(normalizeDomain("https://www.Exemple.fr:8080/x")).toBe("exemple.fr");
  });

  it("accepte un nom nu", () => {
    expect(normalizeDomain("Exemple.FR")).toBe("exemple.fr");
    expect(normalizeDomain("  exemple.fr  ")).toBe("exemple.fr");
  });

  it("garde les sous-domaines autres que www", () => {
    expect(normalizeDomain("http://blog.exemple.fr/a?b=1#c")).toBe("blog.exemple.fr");
  });

  it("retire les identifiants et le point final", () => {
    expect(normalizeDomain("https://user:pass@exemple.fr./")).toBe("exemple.fr");
  });

  it("gère les URL sans schéma et la chaîne vide", () => {
    expect(normalizeDomain("//www.exemple.fr/page")).toBe("exemple.fr");
    expect(normalizeDomain("www.exemple.fr/page")).toBe("exemple.fr");
    expect(normalizeDomain("")).toBe("");
  });
});

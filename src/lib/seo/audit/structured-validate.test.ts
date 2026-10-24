import { describe, expect, it } from "vitest";
import { validateStructuredData } from "./structured-validate";
import type { SchemaItem, SchemaNode, SchemaSyntax, SchemaValue, StructuredFinding } from "./structured-types";

// ───────────── Fabrique ─────────────
type P = Record<string, SchemaValue | SchemaValue[]>;
const n = (type: string | string[], props: P = {}, id?: string): SchemaNode => ({
  types: Array.isArray(type) ? type : [type],
  ...(id ? { id } : {}),
  props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, Array.isArray(v) ? v : [v]])),
});
const ref = (id: string): SchemaNode => ({ types: [], id, props: {} });
const el = (node: SchemaNode, syntax: SchemaSyntax = "jsonld", extra: Partial<SchemaItem> = {}): SchemaItem => ({
  syntax,
  node,
  ...(syntax === "jsonld" ? { context: "https://schema.org", block: 0 } : {}),
  ...extra,
});
const run = (...items: SchemaItem[]): StructuredFinding[] => validateStructuredData({ doc: { v: 1, items, truncated: false }, jsonInvalidCount: 0 });
const codes = (f: StructuredFinding[]): string[] => f.map((x) => x.code);

// Nœuds valides complets (aucun constat attendu).
const offer = () => n("Offer", { price: "25000", priceCurrency: "XOF", availability: "https://schema.org/InStock", url: "https://ex.ci/p", priceValidUntil: "2027-01-01", itemCondition: "https://schema.org/NewCondition" });
const product = (over: P = {}) =>
  n("Product", { name: "Chaise", image: "https://ex.ci/i.jpg", description: "d", sku: "S1", brand: "Marque", mpn: "M1", offers: offer(), ...over });
const person = () => n("Person", { name: "Awa", url: "https://ex.ci/awa", image: "https://ex.ci/a.jpg", sameAs: "https://x.com/awa", jobTitle: "CEO" });
const org = (over: P = {}) => n("Organization", { name: "Alliance", url: "https://ex.ci", logo: "https://ex.ci/l.png", sameAs: "https://fb.com/a", contactPoint: n("ContactPoint", {}), ...over });
const local = (over: P = {}) =>
  n("Restaurant", {
    name: "Chez Awa",
    address: n("PostalAddress", { streetAddress: "1 rue", addressLocality: "Abidjan", addressCountry: "CI", postalCode: "00225" }),
    telephone: "+225", url: "https://ex.ci", image: "https://ex.ci/i.jpg", geo: n("GeoCoordinates", { latitude: 5 }), openingHours: "Mo-Fr 09:00-18:00", priceRange: "$$",
    ...over,
  });
const article = (over: P = {}) =>
  n("Article", { headline: "T", image: "https://ex.ci/i.jpg", datePublished: "2024-03-12", dateModified: "2024-03-13T10:00:00+00:00", author: person(), publisher: org(), ...over });

describe("validateStructuredData : cas valides", () => {
  it("document absent ou vide : aucun constat", () => {
    expect(validateStructuredData({ doc: null, jsonInvalidCount: 0 })).toEqual([]);
    expect(run()).toEqual([]);
  });

  it("types complets valides : aucun constat", () => {
    const valid = [
      org(), local(), n("WebSite", { name: "S", url: "https://ex.ci" }), n("WebPage", { name: "P" }), article(), product(), person(),
      n("Event", { name: "E", startDate: "2027-05-01", endDate: "2027-05-02", location: "Abidjan", description: "d", image: "https://ex.ci/e.jpg", offers: offer(), organizer: org(), performer: person(), eventStatus: "EventScheduled", eventAttendanceMode: "Offline" }),
      n("JobPosting", { title: "Dev", description: "d", datePosted: "2027-01-01", hiringOrganization: org(), jobLocation: "Abidjan", validThrough: "2027-02-01", employmentType: "FULL_TIME", baseSalary: "1", identifier: "1", directApply: true }),
      n("Recipe", { name: "R", image: "https://ex.ci/r.jpg", author: person(), datePublished: "2024-01-01", description: "d", prepTime: "PT15M", cookTime: "PT1H", totalTime: "P0DT1H15M", recipeYield: "4", recipeIngredient: "riz", recipeInstructions: "cuire", aggregateRating: n("AggregateRating", { ratingValue: "4.5", ratingCount: 10, bestRating: 5, worstRating: 1 }), nutrition: "x", video: "v", keywords: "k" }),
      n("VideoObject", { name: "V", thumbnailUrl: "https://ex.ci/t.jpg", uploadDate: "2024-01-01T10:00Z", description: "d", contentUrl: "https://ex.ci/v.mp4", duration: "PT2M30S", expires: "2030-01-01" }),
      n("Service", { name: "S", description: "d", provider: org(), areaServed: "CI", serviceType: "Conseil" }),
      n("Course", { name: "C", description: "d", provider: org(), offers: offer(), hasCourseInstance: "x", courseCode: "C1" }),
      n("FAQPage", { mainEntity: [n("Question", { name: "Q?", acceptedAnswer: n("Answer", { text: "R" }) })] }),
      n("BreadcrumbList", {
        itemListElement: [
          n("ListItem", { position: 1, name: "Accueil", item: "https://ex.ci" }),
          n("ListItem", { position: 2, name: "Blog" }),
        ],
      }),
    ];
    for (const node of valid) expect(run(el(node)), node.types[0]).toEqual([]);
  });

  it("type inconnu : jamais validé", () => {
    expect(run(el(n("Vehicle", {})), el(n("Toto", { name: "" })))).toEqual([]);
  });

  it("Offer à 0 avec InStock : pas de constat ; priceSpecification dispense priceCurrency", () => {
    expect(run(el(product({ offers: n("Offer", { price: 0, priceCurrency: "XOF", availability: "InStock", url: "https://ex.ci", priceValidUntil: "2027-01-01", itemCondition: "x" }) })))).toEqual([]);
    const o = n("Offer", { priceSpecification: n("PriceSpecification", {}), availability: "InStock", url: "https://ex.ci", priceValidUntil: "2027-01-01", itemCondition: "x" });
    expect(run(el(product({ offers: o })))).toEqual([]);
  });

  it("premier type connu appliqué ; sous-types usuels reconnus", () => {
    expect(codes(run(el(n(["Toto", "NGO"], {}))))).toEqual(["recommended-missing:NGO.name", "recommended-missing:NGO.url", "recommended-missing:NGO.logo", "recommended-missing:NGO.sameAs", "recommended-missing:NGO.contactPoint"]);
  });

  it("références résolues : présentes, sans constat", () => {
    const o = n("Offer", { price: "1", priceCurrency: "EUR", availability: "InStock", url: "https://ex.ci", priceValidUntil: "2027-01-01", itemCondition: "x" }, "#offre");
    expect(run(el(product({ offers: ref("#offre") })), el(o))).toEqual([]);
    // référence externe non « # » introuvable : traitée comme présente
    expect(run(el(product({ offers: ref("https://autre.ci/o") })))).toEqual([]);
  });
});

describe("validateStructuredData : propriétés requises et recommandées", () => {
  it("required-missing et recommended-missing (message et code)", () => {
    const f = run(el(n("Product", { name: "  " })));
    expect(f[0]).toMatchObject({
      kind: "required-missing",
      code: "required-missing:Product.name",
      type: "Product",
      property: "name",
      syntax: "jsonld",
      message: "Propriété requise « name » absente du type Product.",
      value: null,
    });
    expect(codes(f)).toContain("required-missing:Product.offers");
    expect(codes(f)).toContain("recommended-missing:Product.image");
    expect(codes(f)).toContain("recommended-missing:Product.gtin");
  });

  it("alternatives « a|b » : une seule suffit", () => {
    expect(codes(run(el(product({ offers: [], review: n("Review", {}, "#r") }))))).not.toContain("required-missing:Product.offers");
    expect(codes(run(el(local({ openingHours: [], openingHoursSpecification: n("OpeningHoursSpecification", {}) }))))).toEqual([]);
    expect(codes(run(el(local({ openingHours: [] }))))).toEqual(["recommended-missing:Restaurant.openingHoursSpecification"]);
  });

  it("LocalBusiness : name et address requis ; adresse nœud : propriétés recommandées", () => {
    expect(codes(run(el(local({ name: [], address: [] }))))).toEqual(["required-missing:Restaurant.name", "required-missing:Restaurant.address"]);
    expect(codes(run(el(local({ address: n("PostalAddress", { streetAddress: "1 rue" }) }))))).toEqual([
      "recommended-missing:PostalAddress.addressLocality",
      "recommended-missing:PostalAddress.addressCountry",
      "recommended-missing:PostalAddress.postalCode",
    ]);
  });

  it("Article : headline requise, recommandées", () => {
    expect(codes(run(el(article({ headline: [], image: [], publisher: [] }))))).toEqual([
      "required-missing:Article.headline",
      "recommended-missing:Article.image",
      "recommended-missing:Article.publisher",
    ]);
  });

  it("Offer : priceCurrency requise sans priceSpecification ; price|priceSpecification", () => {
    const f = codes(run(el(product({ offers: n("Offer", { availability: "InStock", url: "https://ex.ci", priceValidUntil: "2027-01-01", itemCondition: "x" }) }))));
    expect(f).toEqual(["required-missing:Offer.price", "required-missing:Offer.priceCurrency"]);
  });

  it("AggregateOffer, AggregateRating, Rating, Review", () => {
    expect(codes(run(el(product({ offers: n("AggregateOffer", {}) }))))).toEqual([
      "required-missing:AggregateOffer.lowPrice",
      "required-missing:AggregateOffer.priceCurrency",
      "recommended-missing:AggregateOffer.highPrice",
      "recommended-missing:AggregateOffer.offerCount",
    ]);
    expect(codes(run(el(product({ aggregateRating: n("AggregateRating", {}) }))))).toEqual([
      "required-missing:AggregateRating.ratingValue",
      "required-missing:AggregateRating.ratingCount",
      "recommended-missing:AggregateRating.bestRating",
      "recommended-missing:AggregateRating.worstRating",
    ]);
    const rev = n("Review", { author: "A", reviewRating: n("Rating", { ratingValue: 4, bestRating: 5, worstRating: 1 }), datePublished: "2024-01-01", reviewBody: "b", name: "n" });
    // imbriqué : itemReviewed non recommandé
    expect(run(el(product({ review: rev })))).toEqual([]);
    // premier niveau : itemReviewed recommandé
    expect(codes(run(el(rev)))).toEqual(["recommended-missing:Review.itemReviewed"]);
    expect(codes(run(el(product({ review: n("Review", { datePublished: "2024-01-01", reviewBody: "b", name: "n", reviewRating: n("Rating", {}) }) }))))).toEqual([
      "required-missing:Review.author",
      "required-missing:Rating.ratingValue",
      "recommended-missing:Rating.bestRating",
      "recommended-missing:Rating.worstRating",
    ]);
  });

  it("FAQPage, Question, Answer", () => {
    expect(codes(run(el(n("FAQPage", {}))))).toEqual(["required-missing:FAQPage.mainEntity"]);
    expect(codes(run(el(n("FAQPage", { mainEntity: n("Question", { acceptedAnswer: n("Answer", {}) }) }))))).toEqual([
      "required-missing:Question.name",
      "required-missing:Answer.text",
    ]);
  });

  it("BreadcrumbList : élément requis, item requis sauf pour le dernier", () => {
    expect(codes(run(el(n("BreadcrumbList", {}))))).toEqual(["required-missing:BreadcrumbList.itemListElement"]);
    const bc = n("BreadcrumbList", {
      itemListElement: [n("ListItem", { position: 1, name: "A" }), n("ListItem", { position: 2, name: "B" }), n("ListItem", { position: 3, name: "C" })],
    });
    expect(codes(run(el(bc)))).toEqual(["required-missing:ListItem.item"]); // dédoublonné
    expect(codes(run(el(n("BreadcrumbList", { itemListElement: n("ListItem", { name: "A" }) }))))).toEqual(["required-missing:ListItem.position"]);
  });

  it("ListItem : nom possible via item", () => {
    const bc = n("BreadcrumbList", { itemListElement: [n("ListItem", { position: 1, item: n("Thing", { name: "A" }) }), n("ListItem", { position: 2 })] });
    expect(codes(run(el(bc)))).toEqual(["required-missing:ListItem.name"]);
  });

  it("Person, Event, Recipe, VideoObject, Service, Course", () => {
    expect(codes(run(el(n("Person", {}))))[0]).toBe("required-missing:Person.name");
    expect(codes(run(el(n("Event", {}))))).toEqual(expect.arrayContaining(["required-missing:Event.name", "required-missing:Event.startDate", "required-missing:Event.location"]));
    expect(codes(run(el(n("Recipe", {}))))).toEqual(expect.arrayContaining(["required-missing:Recipe.name", "required-missing:Recipe.image"]));
    expect(codes(run(el(n("VideoObject", {}))))).toEqual(expect.arrayContaining(["required-missing:VideoObject.thumbnailUrl", "required-missing:VideoObject.uploadDate"]));
    expect(codes(run(el(n("Service", {}))))[0]).toBe("required-missing:Service.name");
    expect(codes(run(el(n("Course", {}))))).toEqual(expect.arrayContaining(["required-missing:Course.description", "required-missing:Course.provider"]));
  });

  it("JobPosting : jobLocation, ou applicantLocationRequirements en télétravail", () => {
    const base = { title: "T", description: "d", datePosted: "2027-01-01", hiringOrganization: org(), validThrough: "2027-02-01", employmentType: "x", baseSalary: "1", identifier: "1", directApply: true };
    expect(codes(run(el(n("JobPosting", base))))).toEqual(["required-missing:JobPosting.jobLocation"]);
    expect(run(el(n("JobPosting", { ...base, jobLocation: "Abidjan" })))).toEqual([]);
    expect(codes(run(el(n("JobPosting", { ...base, jobLocationType: "TELECOMMUTE" }))))).toEqual(["required-missing:JobPosting.applicantLocationRequirements"]);
    expect(run(el(n("JobPosting", { ...base, jobLocationType: "TELECOMMUTE", applicantLocationRequirements: "CI" })))).toEqual([]);
  });
});

describe("validateStructuredData : formats de valeur", () => {
  const invalid = (node: SchemaNode) => run(el(node)).filter((f) => f.kind === "invalid-value");

  it("date : message, valeur tronquée, jours réels", () => {
    const f = invalid(article({ datePublished: "12/03/2024" }));
    expect(f).toHaveLength(1);
    expect(f[0].message).toBe("Valeur invalide pour « datePublished » : « 12/03/2024 » n'est pas une date au format ISO 8601.");
    expect(f[0].code).toBe("invalid-value:Article.datePublished");
    expect(f[0].value).toBe("12/03/2024");
    expect(invalid(article({ datePublished: "2023-02-29" }))).toHaveLength(1);
    expect(invalid(article({ datePublished: "2024-02-29" }))).toHaveLength(0);
    expect(invalid(article({ datePublished: "2024-13-01" }))).toHaveLength(1);
    expect(invalid(article({ datePublished: "2024-03-12T25:00:00" }))).toHaveLength(1);
    expect(invalid(article({ datePublished: "2024-03-12T10:00:00.123Z" }))).toHaveLength(0);
    expect(invalid(article({ datePublished: "2024-03-12T10:00+02:00" }))).toHaveLength(0);
    const long = "x".repeat(500);
    expect(invalid(article({ datePublished: long }))[0].value).toHaveLength(200);
  });

  it("durée ISO 8601", () => {
    const recipe = (d: string) => n("Recipe", { name: "R", image: "https://ex.ci/r.jpg", prepTime: d });
    expect(invalid(recipe("30 minutes"))).toHaveLength(1);
    expect(invalid(recipe("P"))).toHaveLength(1);
    expect(invalid(recipe("PT"))).toHaveLength(1);
    expect(invalid(recipe("PT30M"))).toHaveLength(0);
    expect(invalid(recipe("P1DT2H"))).toHaveLength(0);
    expect(invalid(recipe("P1D"))).toHaveLength(0);
  });

  it("prix", () => {
    const o = (price: SchemaValue) => product({ offers: n("Offer", { price, priceCurrency: "XOF" }) });
    for (const bad of ["25 000", "25,50", "$25", "-3", "abc", true, -1]) expect(invalid(o(bad as SchemaValue)).length, String(bad)).toBe(1);
    for (const good of ["25000", "25.50", 0, 12.5]) expect(invalid(o(good)).length, String(good)).toBe(0);
  });

  it("devise ISO 4217 en majuscules", () => {
    const o = (c: string) => product({ offers: n("Offer", { price: "1", priceCurrency: c }) });
    expect(invalid(o("xof"))).toHaveLength(1);
    expect(invalid(o("FCFA"))).toHaveLength(1);
    expect(invalid(o("XOF"))).toHaveLength(0);
  });

  it("notes : intervalle, compteurs, position", () => {
    const rating = (props: P) => product({ aggregateRating: n("AggregateRating", { ratingCount: 3, ...props }) });
    expect(invalid(rating({ ratingValue: 6 }))).toHaveLength(1);
    expect(invalid(rating({ ratingValue: 0 }))).toHaveLength(1);
    expect(invalid(rating({ ratingValue: "4,5" }))).toHaveLength(1);
    expect(invalid(rating({ ratingValue: 95, bestRating: 100 }))).toHaveLength(0);
    expect(invalid(rating({ ratingValue: 0, worstRating: 0 }))).toHaveLength(0);
    expect(invalid(product({ aggregateRating: n("AggregateRating", { ratingValue: 4, ratingCount: -1 }) }))).toHaveLength(1);
    expect(invalid(product({ aggregateRating: n("AggregateRating", { ratingValue: 4, ratingCount: 2.5 }) }))).toHaveLength(1);
    const bc = n("BreadcrumbList", { itemListElement: [n("ListItem", { position: 0, name: "A" })] });
    expect(invalid(bc)).toHaveLength(1);
  });

  it("disponibilité : énumération avec ou sans préfixe", () => {
    const o = (a: string) => product({ offers: n("Offer", { price: "1", priceCurrency: "EUR", availability: a }) });
    expect(invalid(o("En stock"))).toHaveLength(1);
    expect(invalid(o("InStock"))).toHaveLength(0);
    expect(invalid(o("http://schema.org/PreOrder"))).toHaveLength(0);
    expect(invalid(o("https://schema.org/Nope"))).toHaveLength(1);
  });

  it("adresses : absolue ok, relative = incohérence, autre = invalide ; nœud image : son url", () => {
    expect(invalid(org({ url: "ftp://x" }))).toHaveLength(1);
    expect(invalid(org({ logo: "logo.png" }))).toHaveLength(1);
    expect(invalid(org({ sameAs: ["https://fb.com/a", "facebook"] }))).toHaveLength(1);
    const rel = run(el(org({ logo: "/logo.png" })));
    expect(rel).toHaveLength(1);
    expect(rel[0]).toMatchObject({ kind: "inconsistent", code: "inconsistent:Organization.logo", value: "/logo.png" });
    expect(rel[0].message).toContain("Adresse relative");
    expect(run(el(org({ logo: n("ImageObject", { url: "https://ex.ci/l.png" }) })))).toEqual([]);
    const badImg = run(el(org({ logo: n("ImageObject", { url: "pas une adresse" }) })));
    expect(badImg.map((f) => f.code)).toEqual(["invalid-value:ImageObject.url"]);
    // ListItem.item chaîne
    const bc = n("BreadcrumbList", { itemListElement: [n("ListItem", { position: 1, name: "A", item: "accueil" }), n("ListItem", { position: 2, name: "B" })] });
    expect(invalid(bc).map((f) => f.code)).toEqual(["invalid-value:ListItem.item"]);
  });
});

describe("validateStructuredData : @context", () => {
  const ctx = (context: string | null | undefined, block = 0) => el(n("WebSite", { name: "S", url: "https://ex.ci" }), "jsonld", { context, block });
  const only = (f: StructuredFinding[]) => f.filter((x) => x.kind === "context-invalid");

  it("absent, erroné, valide", () => {
    const abs = only(run(ctx(null)));
    expect(abs).toHaveLength(1);
    expect(abs[0]).toMatchObject({ code: "context-invalid:general", type: "general", syntax: "jsonld" });
    expect(abs[0].message).toContain("absent");
    expect(only(run(ctx("http://exemple.org/ctx")))[0].message).toContain("erroné");
    expect(only(run(ctx("")))).toHaveLength(1);
    for (const ok of ["https://schema.org", "http://schema.org", "https://schema.org/", "http://schema.org/docs/jsonldcontext.json", "https://schema.org https://autre.org"]) {
      expect(only(run(ctx(ok))), ok).toHaveLength(0);
    }
  });

  it("une seule fois par bloc, pas par nœud ; microdata non concerné", () => {
    const a = el(n("WebSite", { name: "S", url: "https://ex.ci" }), "jsonld", { context: null, block: 2 });
    const b = el(n("Person", { name: "A", url: "https://ex.ci/a", image: "https://ex.ci/a.jpg", sameAs: "https://fb.com/a", jobTitle: "x" }), "jsonld", { context: null, block: 2 });
    expect(only(run(a, b))).toHaveLength(1);
    const c = { ...b, block: 3 };
    expect(only(run(a, b, c))).toHaveLength(2);
    expect(only(run(el(n("WebSite", { name: "S", url: "https://ex.ci" }), "microdata")))).toHaveLength(0);
  });
});

describe("validateStructuredData : doublons", () => {
  const site = () => n("WebSite", { name: "S", url: "https://ex.ci" });

  it("type à instance unique répété (même id ou sans id)", () => {
    const f = run(el(site()), el(site()));
    expect(codes(f)).toEqual(["duplicate:WebSite"]);
    expect(run(el({ ...site(), id: "#a" }), el({ ...site(), id: "#b" }))).toEqual([]);
    expect(codes(run(el({ ...site(), id: "#a" }), el({ ...site(), id: "#a" })))).toEqual(["duplicate:WebSite"]);
  });

  it("un constat par type concerné", () => {
    expect(codes(run(el(site()), el(site()), el(site())))).toEqual(["duplicate:WebSite"]);
  });

  it("Product non concerné par (a) mais par (b) : JSON-LD et microdonnées", () => {
    expect(run(el(product()), el(product()))).toEqual([]);
    const f = run(el(product()), el(product(), "microdata"));
    expect(codes(f)).toEqual(["duplicate:Product"]);
    expect(f[0].syntax).toBe("microdata");
    expect(codes(run(el(org()), el(org(), "rdfa")))).toEqual(["duplicate:Organization"]);
    // WebSite n'est pas dans la liste (b)
    expect(run(el(site()), el(site(), "microdata"))).toEqual([]);
  });
});

describe("validateStructuredData : incohérences", () => {
  const inc = (node: SchemaNode) => run(el(node)).filter((f) => f.kind === "inconsistent");

  it("AggregateRating avec compteur nul", () => {
    const f = inc(product({ aggregateRating: n("AggregateRating", { ratingValue: 4, ratingCount: 0 }) }));
    expect(codes(f)).toEqual(["inconsistent:AggregateRating.ratingCount"]);
    expect(inc(product({ aggregateRating: n("AggregateRating", { ratingCount: 0 }) }))).toHaveLength(0);
  });

  it("dates inversées : Event, JobPosting, Article", () => {
    const ev = n("Event", { name: "E", startDate: "2027-05-02", endDate: "2027-05-01", location: "x" });
    expect(codes(inc(ev))).toEqual(["inconsistent:Event.endDate"]);
    const job = n("JobPosting", { title: "t", description: "d", datePosted: "2027-02-01", validThrough: "2027-01-01", hiringOrganization: org(), jobLocation: "x" });
    expect(codes(inc(job))).toEqual(["inconsistent:JobPosting.validThrough"]);
    expect(codes(inc(article({ datePublished: "2024-03-12", dateModified: "2024-03-11" })))).toEqual(["inconsistent:Article.dateModified"]);
    expect(inc(article({ datePublished: "2024-03-12", dateModified: "2024-03-12" }))).toHaveLength(0);
  });

  it("AggregateOffer lowPrice > highPrice", () => {
    const o = n("AggregateOffer", { lowPrice: "50", highPrice: "10", priceCurrency: "EUR", offerCount: 3 });
    expect(codes(inc(product({ offers: o })))).toEqual(["inconsistent:AggregateOffer.lowPrice"]);
  });

  it("fil d'Ariane : positions dupliquées ou non consécutives", () => {
    const mk = (...pos: number[]) =>
      n("BreadcrumbList", { itemListElement: pos.map((p, i) => n("ListItem", { position: p, name: "N" + p, ...(i < pos.length - 1 ? { item: "https://ex.ci/" + p } : {}) })) });
    expect(inc(mk(1, 2, 3))).toHaveLength(0);
    expect(inc(mk(2, 1, 3))).toHaveLength(0);
    expect(codes(inc(mk(1, 3)))).toEqual(["inconsistent:BreadcrumbList.itemListElement"]);
    expect(codes(inc(mk(2, 3)))).toEqual(["inconsistent:BreadcrumbList.itemListElement"]);
    const dup = inc(mk(1, 1, 2));
    expect(dup[0].message).toContain("dupliquées");
  });

  it("référence « # » introuvable", () => {
    const f = inc(product({ offers: ref("#absent") }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "inconsistent:Product.offers", value: "#absent" });
  });
});

describe("validateStructuredData : json-invalid, robustesse, performance", () => {
  it("json-invalid : un constat par page ; doc null : seulement lui", () => {
    const f = validateStructuredData({ doc: null, jsonInvalidCount: 3 });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "json-invalid", code: "json-invalid:general", type: "general", property: null, syntax: "jsonld" });
    expect(f[0].message).toContain("3");
    const g = validateStructuredData({ doc: { v: 1, items: [el(n("Product", {}))], truncated: false }, jsonInvalidCount: 1 });
    expect(g[0].kind).toBe("json-invalid");
    expect(g.length).toBeGreaterThan(1);
  });

  it("cycle de références : pas de boucle infinie", () => {
    const a = n("Organization", { name: "A", url: "https://ex.ci", logo: "https://ex.ci/l", sameAs: "https://fb.com/a" }, "#a");
    const b = n("Person", { name: "B" }, "#b");
    a.props.founder = [b];
    b.props.worksFor = [a];
    expect(() => run(el(a), el(b))).not.toThrow();
    const f = run(el(a));
    expect(Array.isArray(f)).toBe(true);
  });

  it("ne lève jamais sur des entrées malformées", () => {
    const bad = { doc: { v: 1, items: [{ syntax: "jsonld", node: { types: "x", props: null } }, null, { syntax: "jsonld", node: { types: ["Product"], props: { name: "oups", offers: 5 } } }], truncated: false }, jsonInvalidCount: 0 };
    expect(() => validateStructuredData(bad as never)).not.toThrow();
    expect(() => validateStructuredData(null as never)).not.toThrow();
  });

  it("dédoublonnage par élément et plafond de 3 par code et par page", () => {
    const reviews = [n("Review", {}), n("Review", {})];
    const f = run(el(product({ review: reviews })));
    expect(codes(f).filter((c) => c === "required-missing:Review.author")).toHaveLength(1);
    const many = Array.from({ length: 6 }, () => el(n("Product", { name: "P" })));
    const g = run(...many);
    expect(codes(g).filter((c) => c === "required-missing:Product.offers")).toHaveLength(3);
  });

  it("ordre stable et déterministe", () => {
    const items = [el(n("Product", {})), el(article({ headline: [] }))];
    expect(codes(run(...items))).toEqual(codes(run(...items)));
    const c = codes(run(...items));
    expect(c.indexOf("required-missing:Product.name")).toBeLessThan(c.indexOf("required-missing:Article.headline"));
  });

  it("80 éléments en quelques millisecondes", () => {
    const items = Array.from({ length: 80 }, (_, i) => el(product({ name: "P" + i })));
    const t0 = performance.now();
    run(...items);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe("validateStructuredData : recommandés de Organization et Person limités au premier niveau", () => {
  it("Article avec author Person et publisher Organization minimaux : aucun avertissement sur ces types", () => {
    const f = run(el(article({ author: n("Person", { name: "Awa" }), publisher: n("Organization", { name: "Alliance" }) })));
    expect(f.filter((x) => x.type === "Person" || x.type === "Organization")).toEqual([]);
  });
  it("Person et Organization de premier niveau restent contrôlées", () => {
    expect(codes(run(el(n("Person", { name: "Awa" }))))).toContain("recommended-missing:Person.url");
    expect(codes(run(el(n("Organization", { name: "Alliance" }))))).toContain("recommended-missing:Organization.url");
  });
  it("une Person imbriquée sans nom reste une propriété requise absente", () => {
    expect(codes(run(el(article({ author: n("Person", {}) }))))).toContain("required-missing:Person.name");
  });
});

describe("validateStructuredData : prix en XOF, BIF", () => {
  it("une devise active peu courante n'est pas invalide", () => {
    const f = run(el(product({ offers: n("Offer", { price: "1000", priceCurrency: "BIF", availability: "InStock", url: "https://ex.ci/p", priceValidUntil: "2027-01-01", itemCondition: "NewCondition" }) })));
    expect(f.filter((x) => x.kind === "invalid-value")).toEqual([]);
  });
});

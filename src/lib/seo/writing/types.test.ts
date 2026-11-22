import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DESCRIPTION_LENGTH,
  EMPTY_WRITING_PROFILE,
  MAX_BRIEF_SOURCES,
  MAX_CONTENT_LENGTH,
  READABILITY_LEVELS,
  SEO_CHECK_IDS,
  SEO_CHECK_LABELS,
  SELECTION_COMMANDS,
  TITLE_LENGTH,
  TONE_LEVELS,
  briefAiOutputSchema,
  briefFingerprint,
  isBriefValidated,
  withBriefValidation,
  buildProposal,
  contentBriefSchema,
  countWords,
  countWordsInHtml,
  createDocumentSchema,
  emptyBrief,
  htmlToText,
  isProfileEmpty,
  lengthStatus,
  normalizeKeyword,
  pageOptimizationRequestSchema,
  pageSuggestionsAiSchema,
  parseStoredAvoidWords,
  parseStoredBrief,
  readabilityLevel,
  saveVersionSchema,
  selectionCommandRequestSchema,
  siteWritingProfileSchema,
  titleProposalsAiSchema,
  toPageSuggestions,
  toTitleDescriptionProposals,
  toneLabel,
  topicIdFromLabel,
  updateDocumentSchema,
} from "./types";

function firstMessage(result: { success: boolean; error?: z.ZodError }): string {
  return result.error?.issues[0]?.message ?? "";
}

/** Parcourt un schéma JSON : chaque objet doit interdire les propriétés en plus et toutes les exiger. */
function collectStrictnessErrors(node: unknown, path = "#"): string[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n, i) => collectStrictnessErrors(n, `${path}[${i}]`));
  const obj = node as Record<string, unknown>;
  const errors: string[] = [];
  if (obj.properties && typeof obj.properties === "object") {
    const keys = Object.keys(obj.properties);
    const required = Array.isArray(obj.required) ? (obj.required as string[]) : [];
    if (obj.additionalProperties !== false) errors.push(`${path}: additionalProperties n'est pas false`);
    for (const key of keys) if (!required.includes(key)) errors.push(`${path}.${key}: propriété facultative`);
  }
  for (const [key, value] of Object.entries(obj)) errors.push(...collectStrictnessErrors(value, `${path}/${key}`));
  return errors;
}

describe("fiche du site", () => {
  it("expose cinq niveaux de ton ordonnés", () => {
    expect(TONE_LEVELS.map((t) => t.id)).toEqual([1, 2, 3, 4, 5]);
    expect(TONE_LEVELS.map((t) => t.label)).toEqual(["Très familier", "Familier", "Neutre", "Soutenu", "Très soutenu"]);
    expect(toneLabel(4)).toBe("Soutenu");
    expect(toneLabel(99)).toBe("Neutre");
  });

  it("accepte une fiche valide et nettoie les espaces", () => {
    const r = siteWritingProfileSchema.safeParse({ activity: "  Cabinet  ", audience: "PME", tone: 4, avoidWords: [" bref "], instructions: "" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.activity).toBe("Cabinet");
      expect(r.data.avoidWords).toEqual(["bref"]);
    }
  });

  it("refuse les valeurs hors bornes avec des messages français", () => {
    const base = { ...EMPTY_WRITING_PROFILE };
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, tone: 6 }))).toBe("Le ton doit être compris entre 1 et 5.");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, tone: 2.5 }))).toContain("entier");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, activity: "a".repeat(501) }))).toContain("500");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, instructions: "a".repeat(2001) }))).toContain("2000");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, avoidWords: Array(51).fill("x") }))).toContain("50");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, avoidWords: ["a".repeat(61)] }))).toContain("60");
    expect(firstMessage(siteWritingProfileSchema.safeParse({ ...base, avoidWords: ["  "] }))).toContain("vide");
  });

  it("détecte une fiche vide", () => {
    expect(isProfileEmpty(EMPTY_WRITING_PROFILE)).toBe(true);
    expect(isProfileEmpty(null)).toBe(true);
    expect(isProfileEmpty({ ...EMPTY_WRITING_PROFILE, tone: 5 })).toBe(true);
    expect(isProfileEmpty({ ...EMPTY_WRITING_PROFILE, activity: "Plomberie" })).toBe(false);
    expect(isProfileEmpty({ ...EMPTY_WRITING_PROFILE, avoidWords: ["bref"] })).toBe(false);
  });

  it("relit la colonne JSON des mots à éviter", () => {
    expect(parseStoredAvoidWords('["a"," ","b"]')).toEqual(["a", "b"]);
    expect(parseStoredAvoidWords("pas du json")).toEqual([]);
    expect(parseStoredAvoidWords('{"a":1}')).toEqual([]);
    expect(parseStoredAvoidWords(null)).toEqual([]);
  });
});

describe("brief", () => {
  it("relit un objet vide avec les valeurs par défaut", () => {
    const brief = contentBriefSchema.parse({});
    expect(brief.keyword).toBe("");
    expect(brief.wordCount.target).toBeGreaterThan(0);
    expect(brief.tone).toBe(3);
    expect(brief.topics).toEqual([]);
    expect(brief.sources).toEqual([]);
  });

  it("est tolérant avec des valeurs abîmées", () => {
    const brief = contentBriefSchema.parse({ keyword: 3, wordCount: "x", tone: 9, terms: "oups", topics: [{ id: "a", label: "A" }] });
    expect(brief.keyword).toBe("");
    expect(brief.tone).toBe(3);
    expect(brief.terms).toEqual([]);
    expect(brief.topics).toEqual([{ id: "a", label: "A", terms: [], urls: [], pageCount: 0 }]);
  });

  it("conserve un brief complet à l'identique", () => {
    const brief = {
      ...emptyBrief("plomberie paris"),
      terms: [{ term: "fuite", weight: 0.8, occurrences: 3 }],
      outline: [{ level: 2 as const, title: "Les tarifs" }],
      sources: [{ url: "https://exemple.com", title: "Ex", wordCount: 800, readAt: "2026-10-22T10:00:00.000Z" }],
    };
    expect(contentBriefSchema.parse(brief)).toEqual(brief);
  });

  it("emptyBrief et parseStoredBrief", () => {
    expect(emptyBrief("  mot ").keyword).toBe("mot");
    expect(parseStoredBrief("{pas du json", "mot").keyword).toBe("mot");
    expect(parseStoredBrief("{}", "mot").keyword).toBe("mot");
    expect(parseStoredBrief(JSON.stringify({ keyword: "autre" }), "mot").keyword).toBe("autre");
    expect(parseStoredBrief(null).keyword).toBe("");
  });

  it("valide la sortie du modèle", () => {
    const ok = { topics: [{ label: "Prix", terms: ["tarif"], pageCount: 4 }], outline: [{ level: 2, title: "Prix" }], questions: ["Combien ?"], tone: 3 };
    expect(briefAiOutputSchema.safeParse(ok).success).toBe(true);
    expect(briefAiOutputSchema.safeParse({ ...ok, tone: 8 }).success).toBe(false);
    expect(briefAiOutputSchema.safeParse({ ...ok, outline: [{ level: 4, title: "x" }] }).success).toBe(false);
    expect(briefAiOutputSchema.safeParse({ ...ok, topics: [{ label: "Prix", terms: [], pageCount: MAX_BRIEF_SOURCES + 1 }] }).success).toBe(false);
  });
});

describe("schémas stricts de la sortie du modèle", () => {
  const schemas = {
    briefAiOutputSchema,
    titleProposalsAiSchema,
    pageSuggestionsAiSchema,
  };
  for (const [name, schema] of Object.entries(schemas)) {
    it(`${name} : aucune propriété facultative`, () => {
      const json = z.toJSONSchema(schema as z.ZodType);
      expect(collectStrictnessErrors(json)).toEqual([]);
    });
  }

  it("le contrôle détecte bien une propriété facultative", () => {
    const json = z.toJSONSchema(z.object({ a: z.string(), b: z.string().optional() }));
    expect(collectStrictnessErrors(json).length).toBeGreaterThan(0);
  });
});

describe("lisibilité", () => {
  it("découpe les niveaux aux bornes documentées", () => {
    expect(readabilityLevel(100).id).toBe("very_easy");
    expect(readabilityLevel(80).id).toBe("very_easy");
    expect(readabilityLevel(79.9).id).toBe("easy");
    expect(readabilityLevel(70).id).toBe("easy");
    expect(readabilityLevel(69.9).id).toBe("fairly_easy");
    expect(readabilityLevel(60).id).toBe("fairly_easy");
    expect(readabilityLevel(59.9).id).toBe("fairly_hard");
    expect(readabilityLevel(50).id).toBe("fairly_hard");
    expect(readabilityLevel(49.9).id).toBe("hard");
    expect(readabilityLevel(30).id).toBe("hard");
    expect(readabilityLevel(29.9).id).toBe("very_hard");
    expect(readabilityLevel(-20).id).toBe("very_hard");
    expect(readabilityLevel(130).id).toBe("very_easy");
  });

  it("donne les libellés et gère les valeurs non numériques", () => {
    expect(readabilityLevel(85).label).toBe("Très facile");
    expect(readabilityLevel(10).label).toBe("Très difficile");
    expect(readabilityLevel(Number.NaN).id).toBe("very_hard");
    expect(READABILITY_LEVELS).toHaveLength(6);
  });
});

describe("titres et descriptions", () => {
  it("fixe les longueurs", () => {
    expect(TITLE_LENGTH).toEqual({ min: 30, ideal: 55, max: 60 });
    expect(DESCRIPTION_LENGTH).toEqual({ min: 70, ideal: 140, max: 160 });
  });

  it("contrôle la longueur d'un titre", () => {
    expect(lengthStatus("title", "a".repeat(29))).toBe("short");
    expect(lengthStatus("title", "a".repeat(30))).toBe("ok");
    expect(lengthStatus("title", "a".repeat(60))).toBe("ok");
    expect(lengthStatus("title", "a".repeat(61))).toBe("long");
    expect(lengthStatus("title", "  " + "a".repeat(60) + "  ")).toBe("ok");
    expect(lengthStatus("title", "")).toBe("short");
  });

  it("contrôle la longueur d'une description", () => {
    expect(lengthStatus("description", "a".repeat(69))).toBe("short");
    expect(lengthStatus("description", "a".repeat(70))).toBe("ok");
    expect(lengthStatus("description", "a".repeat(160))).toBe("ok");
    expect(lengthStatus("description", "a".repeat(161))).toBe("long");
  });

  it("construit les propositions", () => {
    expect(buildProposal("title", "  court ")).toEqual({ text: "court", length: 5, status: "short" });
    const out = toTitleDescriptionProposals({
      titles: ["a".repeat(40), "b", "c".repeat(70)],
      descriptions: ["d".repeat(100), "e", "f".repeat(200)],
    });
    expect(out.titles.map((t) => t.status)).toEqual(["ok", "short", "long"]);
    expect(out.descriptions.map((t) => t.status)).toEqual(["ok", "short", "long"]);
  });

  it("exige exactement trois titres et trois descriptions", () => {
    const three = ["a", "b", "c"];
    expect(titleProposalsAiSchema.safeParse({ titles: three, descriptions: three }).success).toBe(true);
    expect(titleProposalsAiSchema.safeParse({ titles: ["a", "b"], descriptions: three }).success).toBe(false);
    expect(titleProposalsAiSchema.safeParse({ titles: three, descriptions: [...three, "d"] }).success).toBe(false);
  });
});

describe("documents", () => {
  it("valide la création", () => {
    const r = createDocumentSchema.safeParse({ keyword: "  plomberie  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.keyword).toBe("plomberie");
    expect(firstMessage(createDocumentSchema.safeParse({ keyword: "  " }))).toBe("Indiquez le mot-clé cible.");
    expect(firstMessage(createDocumentSchema.safeParse({}))).toBe("Indiquez le mot-clé cible.");
    expect(createDocumentSchema.safeParse({ keyword: "x", type: "ARTICLE", title: "", sourceUrl: "" }).success).toBe(true);
    expect(firstMessage(createDocumentSchema.safeParse({ keyword: "x", type: "AUTRE" }))).toBe("Le type de document est invalide.");
  });

  it("n'accepte que des adresses http et https", () => {
    expect(createDocumentSchema.safeParse({ keyword: "x", sourceUrl: "https://exemple.com/page" }).success).toBe(true);
    expect(createDocumentSchema.safeParse({ keyword: "x", sourceUrl: "http://exemple.com" }).success).toBe(true);
    expect(firstMessage(createDocumentSchema.safeParse({ keyword: "x", sourceUrl: "javascript:alert(1)" }))).toContain("http");
    expect(createDocumentSchema.safeParse({ keyword: "x", sourceUrl: "ftp://exemple.com" }).success).toBe(false);
    expect(createDocumentSchema.safeParse({ keyword: "x", sourceUrl: "exemple.com" }).success).toBe(false);
  });

  it("accepte un brief partiel à la création", () => {
    const r = createDocumentSchema.safeParse({ keyword: "x", brief: { keyword: "x" } });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.brief?.wordCount.target).toBeGreaterThan(0);
  });

  it("valide la mise à jour", () => {
    expect(updateDocumentSchema.safeParse({ title: "T" }).success).toBe(true);
    expect(updateDocumentSchema.safeParse({ status: "VALIDATED" }).success).toBe(true);
    expect(firstMessage(updateDocumentSchema.safeParse({}))).toBe("Aucune modification à enregistrer.");
    expect(firstMessage(updateDocumentSchema.safeParse({ status: "PUBLISHED" }))).toBe("Le statut du document est invalide.");
    expect(updateDocumentSchema.safeParse({ content: "a".repeat(MAX_CONTENT_LENGTH) }).success).toBe(true);
    expect(firstMessage(updateDocumentSchema.safeParse({ content: "a".repeat(MAX_CONTENT_LENGTH + 1) }))).toContain("500000");
  });

  it("valide l'enregistrement d'une version", () => {
    const r = saveVersionSchema.safeParse({ content: "<p>x</p>" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.kind).toBe("MANUAL_SAVE");
    expect(saveVersionSchema.safeParse({ kind: "AI_COMMAND", label: "Reformuler", content: "" }).success).toBe(true);
    expect(saveVersionSchema.safeParse({ kind: "AUTRE", content: "" }).success).toBe(false);
    expect(saveVersionSchema.safeParse({ title: "T" }).success).toBe(false);
  });
});

describe("commandes sur la sélection", () => {
  it("liste les cinq commandes en français avec un effort faible", () => {
    expect(SELECTION_COMMANDS.map((c) => c.label)).toEqual(["Reformuler", "Développer", "Résumer", "Rédiger la suite", "Poser une question"]);
    expect(SELECTION_COMMANDS.every((c) => c.effort === "low")).toBe(true);
  });

  it("valide les requêtes", () => {
    expect(selectionCommandRequestSchema.safeParse({ command: "rephrase", selection: "Un texte." }).success).toBe(true);
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "rephrase", selection: "  " }))).toContain("Sélectionnez");
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "autre", selection: "x" }))).toBe("La commande est inconnue.");
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "expand", selection: "a".repeat(20_001) }))).toContain("20000");
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "expand", selection: "x", context: "a".repeat(8_001) }))).toContain("8000");
  });

  it("exige une question pour « ask »", () => {
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "ask", selection: "x" }))).toBe("Posez votre question.");
    expect(firstMessage(selectionCommandRequestSchema.safeParse({ command: "ask", selection: "x", question: "  " }))).toBe("Posez votre question.");
    expect(selectionCommandRequestSchema.safeParse({ command: "ask", selection: "x", question: "Pourquoi ?" }).success).toBe(true);
  });
});

describe("optimisation d'une page existante", () => {
  it("n'accepte que http et https", () => {
    expect(pageOptimizationRequestSchema.safeParse({ url: " https://exemple.com/a " }).success).toBe(true);
    expect(firstMessage(pageOptimizationRequestSchema.safeParse({ url: "file:///etc/passwd" }))).toContain("http");
    expect(firstMessage(pageOptimizationRequestSchema.safeParse({ url: "" }))).toContain("Indiquez");
    expect(pageOptimizationRequestSchema.safeParse({}).success).toBe(false);
  });

  it("attribue des identifiants aux suggestions", () => {
    const parsed = pageSuggestionsAiSchema.parse({
      suggestions: [
        { kind: "title", target: "Accueil", proposal: "Plomberie à Paris", reason: "Mot-clé absent" },
        { kind: "image_alt", target: "", proposal: "Photo d'un robinet", reason: "Alt vide" },
      ],
    });
    expect(toPageSuggestions(parsed).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(pageSuggestionsAiSchema.safeParse({ suggestions: [{ kind: "autre", target: "", proposal: "x", reason: "y" }] }).success).toBe(false);
  });
});

describe("catalogue SEO", () => {
  it("a un libellé pour chaque contrôle", () => {
    expect(SEO_CHECK_IDS).toHaveLength(10);
    for (const id of SEO_CHECK_IDS) expect(SEO_CHECK_LABELS[id]).toBeTruthy();
  });
});

describe("fonctions de confort", () => {
  it("compte les mots", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   ")).toBe(0);
    expect(countWords("Bonjour tout le monde")).toBe(4);
    expect(countWords("L'homme est peut-être là, 3 fois.")).toBe(6);
    expect(countWords("Café crème — très bon")).toBe(4);
  });

  it("convertit le HTML en texte", () => {
    expect(htmlToText("")).toBe("");
    expect(htmlToText("<p>Un <strong>mot</strong></p><p>Deux</p>")).toBe("Un mot\nDeux");
    expect(htmlToText("<h2>Titre</h2><ul><li>a</li><li>b</li></ul>")).toBe("Titre\na\nb");
    expect(htmlToText("a<br>b")).toBe("a\nb");
    expect(htmlToText("<style>p{}</style><script>alert(1)</script><p>ok</p>")).toBe("ok");
    expect(htmlToText("<!-- note --><p>vu</p>")).toBe("vu");
    expect(htmlToText("<p>Caf&eacute; &amp; cr&egrave;me&nbsp;&#233;&#x41; &inconnu;</p>")).toBe("Café & crème éA &inconnu;");
    expect(htmlToText('<img alt="x" src="a.png"><a href="/p">lien</a>')).toBe("lien");
  });

  it("compte les mots d'un contenu HTML", () => {
    expect(countWordsInHtml("<p>Un deux</p><p>trois</p>")).toBe(3);
    expect(countWordsInHtml("<p>un</p><p>deux</p>")).toBe(2);
  });

  it("normalise un mot-clé", () => {
    expect(normalizeKeyword("  Plomberie   PARIS ")).toBe("plomberie paris");
    expect(normalizeKeyword("ÉLECTRICIEN")).toBe("électricien");
    expect(normalizeKeyword("")).toBe("");
    expect(normalizeKeyword("café ")).toBe("café");
  });

  it("fabrique des identifiants de sujet", () => {
    expect(topicIdFromLabel("Prix & tarifs")).toBe("prix-tarifs");
    expect(topicIdFromLabel("Éléments d'équipement")).toBe("elements-d-equipement");
    expect(topicIdFromLabel("???", 2)).toBe("sujet-3");
  });
});

describe("validation du brief (empreinte)", () => {
  const base = () => ({ ...emptyBrief("logiciel immo"), outline: [{ level: 2 as const, title: "Pourquoi un logiciel" }] });

  it("un brief non validé, ou sans plan ni sujet, n'est pas validé", () => {
    expect(isBriefValidated(base())).toBe(false);
    expect(isBriefValidated(withBriefValidation(emptyBrief("x"), true))).toBe(false);
  });

  it("validé tant que son contenu ne change pas, quel que soit l'ordre des clés", () => {
    const validated = withBriefValidation(base(), true);
    expect(isBriefValidated(validated)).toBe(true);
    const { keyword, ...others } = validated;
    expect(isBriefValidated({ keyword, ...others })).toBe(true);
    expect(isBriefValidated(JSON.parse(JSON.stringify(validated)))).toBe(true);
  });

  it("toute modification du brief retire la validation ; retirer la validation efface l'empreinte", () => {
    const validated = withBriefValidation(base(), true);
    expect(isBriefValidated({ ...validated, questions: ["Combien ça coûte ?"] })).toBe(false);
    expect(isBriefValidated({ ...validated, tone: 5 })).toBe(false);
    expect(withBriefValidation(validated, false).validatedFingerprint).toBeUndefined();
    expect(briefFingerprint(validated)).toBe(briefFingerprint(base()));
  });

  it("le schéma conserve l'empreinte et tolère une valeur invalide", () => {
    const validated = withBriefValidation(base(), true);
    expect(contentBriefSchema.parse(validated).validatedFingerprint).toBe(validated.validatedFingerprint);
    expect(contentBriefSchema.parse({ ...base(), validatedFingerprint: 42 }).validatedFingerprint).toBeUndefined();
  });
});

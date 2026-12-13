/* eslint-disable @typescript-eslint/no-explicit-any -- le schéma JSON est inspecté librement */
/** Schéma envoyé à l'API : mots-clés non garantis retirés et reportés dans la description, mode strict piloté par la constante. */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

const etat = vi.hoisted(() => ({ strict: true }));
vi.mock("../moteur-types", async (importOriginal) => {
  const original = await importOriginal<typeof import("../moteur-types")>();
  return {
    ...original,
    get OUTILS_MODE_STRICT() {
      return etat.strict;
    },
  };
});

import { buildJsonSchema } from "@/lib/seo/ai/client";
import { definirOutil, nettoyerSchemaApi, problemesSchemaApi, reussite, schemaOutilApi } from "./contrat";

const outilDe = (schema: z.ZodType) =>
  definirOutil({ nom: "outil_exemple", groupe: "noyau", libelle: "Exemple", description: "  Un outil.  ", genre: "LECTURE", schema, executer: () => reussite(null, "x") });

const MOTS = [
  "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "pattern", "format", "minItems", "maxItems", "uniqueItems", "minProperties", "maxProperties",
];

function motsPresents(noeud: unknown, trouves: string[] = []): string[] {
  if (Array.isArray(noeud)) noeud.forEach((n) => motsPresents(n, trouves));
  else if (noeud && typeof noeud === "object") {
    for (const [k, v] of Object.entries(noeud)) {
      if (MOTS.includes(k) && typeof v !== "object") trouves.push(k);
      if (k === "properties") for (const enfant of Object.values(v as object)) motsPresents(enfant, trouves);
      else motsPresents(v, trouves);
    }
  }
  return trouves;
}

describe("schemaOutilApi : nettoyage", () => {
  it("retire tous les mots-clés non garantis et reporte les contraintes en français", () => {
    const outil = outilDe(
      z.object({
        titre: z.string().min(1).max(200).describe("Titre du billet."),
        note: z.number().min(1).max(50),
        nombre: z.number().int().min(0),
        liste: z.array(z.string()).max(20),
        courriel: z.email(),
        code: z.string().regex(/^[A-Z]{3}$/),
        pas: z.number().multipleOf(5),
      }),
    );
    const { parameters } = schemaOutilApi(outil).function as { parameters: Record<string, any> };
    expect(motsPresents(parameters)).toEqual([]);
    const p = parameters.properties;
    expect(p.titre.description).toBe("Titre du billet. Longueur : 1 à 200 caractères.");
    expect(p.note.description).toBe("Entre 1 et 50.");
    expect(p.nombre.description).toBe("Minimum : 0.");
    expect(p.liste.description).toBe("20 éléments au plus.");
    expect(p.courriel.description).toBe("Format : email.");
    expect(p.code.description).toContain("^[A-Z]{3}$");
    expect(p.pas.description).toBe("Multiple de 5.");
    // la structure reste intacte
    expect(parameters.required).toEqual(["titre", "note", "nombre", "liste", "courriel", "code", "pas"]);
    expect(parameters.additionalProperties).toBe(false);
  });

  it("ignore les bornes de sécurité entières de zod : aucune mention", () => {
    const brut = buildJsonSchema(z.object({ n: z.number().int() })) as any;
    expect(brut.properties.n.maximum).toBe(Number.MAX_SAFE_INTEGER);
    const { parameters } = schemaOutilApi(outilDe(z.object({ n: z.number().int() }))).function as { parameters: Record<string, any> };
    expect(parameters.properties.n.description).toBeUndefined();
    expect(parameters.properties.n.maximum).toBeUndefined();
  });

  it("garde les bornes réelles d'un entier borné d'un seul côté", () => {
    const { parameters } = schemaOutilApi(outilDe(z.object({ n: z.number().int().max(10) }))).function as { parameters: Record<string, any> };
    expect(parameters.properties.n.description).toBe("Maximum : 10.");
  });

  it("ne retire rien dans les noms de champs : un champ peut s'appeler format ou pattern", () => {
    const { parameters } = schemaOutilApi(
      outilDe(z.object({ format: z.string().max(10), pattern: z.string(), minimum: z.number().nullable() })),
    ).function as { parameters: Record<string, any> };
    expect(Object.keys(parameters.properties)).toEqual(["format", "pattern", "minimum"]);
    expect(parameters.properties.format.description).toBe("Longueur : 10 caractères au plus.");
    expect(parameters.required).toEqual(["format", "pattern", "minimum"]);
  });

  it("descend dans les unions, les nullables, les listes d'objets et les définitions", () => {
    const element = z.object({ nom: z.string().min(2).max(30) });
    const schema = z.object({
      valeur: z.union([z.string().max(5), z.number().min(1)]),
      option: z.string().min(1).max(40).nullable(),
      elements: z.array(element).min(1).max(3),
    });
    const brut = buildJsonSchema(schema);
    expect(problemesSchemaApi(brut)).toEqual([]);
    const { parameters } = schemaOutilApi(outilDe(schema)).function as { parameters: Record<string, any> };
    expect(motsPresents(parameters)).toEqual([]);
    expect(parameters.properties.valeur.anyOf[0].description).toBe("Longueur : 5 caractères au plus.");
    expect(parameters.properties.valeur.anyOf[1].description).toBe("Minimum : 1.");
    expect(parameters.properties.option.anyOf[0].description).toBe("Longueur : 1 à 40 caractères.");
    expect(parameters.properties.elements.description).toBe("Entre 1 et 3 éléments.");
    expect(parameters.properties.elements.items.properties.nom.description).toBe("Longueur : 2 à 30 caractères.");
    // le schéma nettoyé reste valide pour le mode strict
    expect(problemesSchemaApi(parameters)).toEqual([]);
  });

  it("ne duplique pas une description qui dit déjà la contrainte", () => {
    const nettoye = nettoyerSchemaApi({ type: "string", minLength: 1, maxLength: 200, description: "Titre. Longueur : 1 à 200 caractères." });
    expect(nettoye.description).toBe("Titre. Longueur : 1 à 200 caractères.");
    expect(nettoye).not.toHaveProperty("maxLength");
  });

  it("recopie enum, const et valeurs par défaut sans les modifier", () => {
    const nettoye = nettoyerSchemaApi({ type: "object", properties: { a: { enum: [{ pattern: "x" }], type: "string" } } }) as any;
    expect(nettoye.properties.a.enum).toEqual([{ pattern: "x" }]);
  });

  it("ne modifie pas le schéma d'origine", () => {
    const original = { type: "string", minLength: 1 };
    nettoyerSchemaApi(original);
    expect(original).toEqual({ type: "string", minLength: 1 });
  });
});

describe("schemaOutilApi : mode strict et vérification", () => {
  it("strict suit la constante OUTILS_MODE_STRICT", () => {
    const outil = outilDe(z.object({ a: z.string() }));
    etat.strict = true;
    expect(schemaOutilApi(outil).function.strict).toBe(true);
    etat.strict = false;
    try {
      expect(schemaOutilApi(outil).function.strict).toBe(false);
    } finally {
      etat.strict = true;
    }
  });

  it("garde nom et description nettoyée, et refuse toujours un schéma incompatible (schéma brut)", () => {
    const api = schemaOutilApi(outilDe(z.object({ a: z.string() })));
    expect(api).toMatchObject({ type: "function", function: { name: "outil_exemple", description: "Un outil." } });
    expect(() => schemaOutilApi(outilDe(z.object({ a: z.string().optional() })))).toThrow();
    expect(() => schemaOutilApi(outilDe(z.object({ m: z.record(z.string(), z.string()) })))).toThrow(/ouvert/);
  });
});

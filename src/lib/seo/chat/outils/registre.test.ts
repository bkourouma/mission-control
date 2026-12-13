/**
 * Intégrité du registre : les listes RÉELLES des lots 2, 3 et 4 (ce test doit rester vert quand elles se remplissent), puis
 * des outils fautifs fabriqués ici pour prouver que `verifierIntegrite` détecte chaque défaut.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CONFIRMATION_JAMAIS, CONFIRMATION_TOUJOURS, definirOutil, reussite, type OutilChat } from "./contrat";
import { OUTILS_ACTIONS } from "./actions";
import { OUTILS_LECTURE } from "./lecture";
import { outilsExposes, outilsPourApi, problemesOutil, tousLesOutils, trouverOutil, verifierIntegrite } from "./registre";
import { OUTILS_TACHES } from "./taches";

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => vi.clearAllMocks());
afterAll(() => erreurConsole.mockRestore());

describe("listes réelles", () => {
  it("aucun problème d'intégrité", () => {
    expect(verifierIntegrite()).toEqual([]);
  });

  it("tous les outils sont exposés, trouvables et convertibles pour l'API", () => {
    const outils = tousLesOutils();
    expect(outils).toHaveLength(OUTILS_LECTURE.length + OUTILS_ACTIONS.length + OUTILS_TACHES.length);
    expect(outilsExposes()).toHaveLength(outils.length);
    expect(outilsPourApi()).toHaveLength(outils.length);
    for (const outil of outils) expect(trouverOutil(outil.nom)).toBe(outil);
    expect(erreurConsole).not.toHaveBeenCalled();
  });

  it("chaque dossier respecte son genre (lecture : LECTURE seulement)", () => {
    for (const outil of OUTILS_LECTURE) expect(outil.genre).toBe("LECTURE");
  });
});

// ── Outils fabriqués ──────────────────────────────────────────

const lectureValide = definirOutil({
  nom: "lire_exemple",
  libelle: "Lecture d'exemple",
  description: "Lit des données d'exemple.",
  genre: "LECTURE",
  schema: z.object({ siteId: z.string().nullable() }),
  executer: () => reussite({ lu: true }, "lu"),
});

const ecritureValide = definirOutil({
  nom: "creer_exemple",
  libelle: "Création d'exemple",
  description: "Crée un objet d'exemple.",
  genre: "ECRITURE",
  schema: z.object({ siteId: z.string(), titre: z.string().max(200) }),
  confirmation: { mode: "SELON_ENTREES", decider: (e) => ({ confirmer: true, resume: `Créer « ${e.titre} »`, coutEstimeUsd: 0, siteId: e.siteId }) },
  executer: () => reussite({ id: "x" }, "créé"),
});

/** Outil fautif : copie d'un outil valide avec des champs remplacés ou retirés (valeur `undefined`), hors typage. */
function fautif(base: OutilChat, partiel: Record<string, unknown>): unknown {
  const copie: Record<string, unknown> = { ...base, ...partiel };
  for (const [cle, valeur] of Object.entries(partiel)) if (valeur === undefined) delete copie[cle];
  return copie;
}

describe("verifierIntegrite détecte chaque défaut", () => {
  it("outils valides : aucun problème (lecture explicite « jamais » acceptée)", () => {
    expect(verifierIntegrite([lectureValide, ecritureValide])).toEqual([]);
    expect(verifierIntegrite([definirOutil({ ...lectureValide, nom: "lire_autre", confirmation: CONFIRMATION_JAMAIS })])).toEqual([]);
    for (const confirmation of [CONFIRMATION_JAMAIS, CONFIRMATION_TOUJOURS]) {
      expect(verifierIntegrite([definirOutil({ ...ecritureValide, confirmation })])).toEqual([]);
    }
  });

  const cas: Array<[string, unknown, RegExp]> = [
    ["pas un objet", 42, /ce n'est pas un objet outil/],
    ["nom manquant", fautif(lectureValide, { nom: undefined }), /« nom » manquant/],
    ["nom en majuscules", fautif(lectureValide, { nom: "LirePositions" }), /nom invalide/],
    ["nom avec tiret", fautif(lectureValide, { nom: "lire-positions" }), /nom invalide/],
    ["nom qui commence par _", fautif(lectureValide, { nom: "_lire" }), /nom invalide/],
    ["nom accentué", fautif(lectureValide, { nom: "créer_tâche" }), /nom invalide/],
    ["nom trop long", fautif(lectureValide, { nom: `lire_${"a".repeat(60)}` }), /nom trop long/],
    ["description vide", fautif(lectureValide, { description: "  " }), /« description » manquant ou vide/],
    ["description manquante", fautif(lectureValide, { description: undefined }), /« description » manquant ou vide/],
    ["libellé vide", fautif(lectureValide, { libelle: "" }), /« libelle » manquant ou vide/],
    ["genre manquant", fautif(lectureValide, { genre: undefined }), /« genre » manquant ou invalide/],
    ["genre inconnu", fautif(lectureValide, { genre: "SUPPRESSION" }), /« genre » manquant ou invalide/],
    ["executer manquant", fautif(lectureValide, { executer: undefined }), /« executer » manquant/],
    ["resumer pas une fonction", fautif(lectureValide, { resumer: "résumé" }), /« resumer » doit être une fonction/],
    ["schéma manquant", fautif(lectureValide, { schema: undefined }), /« schema » manquant/],
    ["écriture sans politique", fautif(ecritureValide, { confirmation: undefined }), /ECRITURE doit avoir une politique de confirmation explicite/],
    ["politique au mode inconnu", fautif(ecritureValide, { confirmation: { mode: "PEUT_ETRE" } }), /politique de confirmation invalide/],
    ["politique sans décideur", fautif(ecritureValide, { confirmation: { mode: "SELON_ENTREES" } }), /politique de confirmation invalide/],
    ["politique en texte", fautif(ecritureValide, { confirmation: "TOUJOURS" }), /politique de confirmation invalide/],
    ["lecture à confirmer", fautif(lectureValide, { confirmation: CONFIRMATION_TOUJOURS }), /LECTURE ne demande jamais de confirmation/],
    ["schéma avec .optional()", fautif(lectureValide, { schema: z.object({ siteId: z.string().optional() }) }), /\.nullable\(\)/],
    ["schéma qui n'est pas un objet", fautif(lectureValide, { schema: z.string() }), /objet à la racine/],
    ["schéma avec .default()", fautif(lectureValide, { schema: z.object({ jours: z.number().default(28) }) }), /\.default\(\)/],
    ["schéma avec z.record()", fautif(lectureValide, { schema: z.object({ filtres: z.record(z.string(), z.string()) }) }), /objet ouvert/],
    ["schéma avec transformation", fautif(lectureValide, { schema: z.object({ n: z.string().transform((s) => s.length) }) }), /non convertible/],
    ["schéma avec date", fautif(lectureValide, { schema: z.object({ le: z.date() }) }), /non convertible/],
    [
      "schéma avec union discriminée (oneOf)",
      fautif(lectureValide, { schema: z.object({ a: z.discriminatedUnion("k", [z.object({ k: z.literal("a") }), z.object({ k: z.literal("b") })]) }) }),
      /oneOf/,
    ],
  ];

  it.each(cas)("%s", (_titre, outil, attendu) => {
    const problemes = verifierIntegrite([outil]);
    expect(problemes.some((p) => attendu.test(p)), problemes.join("\n")).toBe(true);
    expect(problemesOutil(outil).length).toBeGreaterThan(0);
  });

  it("nom en double", () => {
    const problemes = verifierIntegrite([lectureValide, definirOutil({ ...lectureValide, libelle: "Autre" })]);
    expect(problemes).toEqual(["nom en double : « lire_exemple » (2 outils)"]);
  });

  it("les problèmes citent l'outil fautif", () => {
    expect(verifierIntegrite([fautif(lectureValide, { description: "" })])[0]).toMatch(/^outil « lire_exemple » : /);
    expect(verifierIntegrite([lectureValide, fautif(lectureValide, { nom: undefined })])[0]).toMatch(/^outil n°2 : /);
  });
});

describe("exposition (échec fermé)", () => {
  const doublon = definirOutil({ ...ecritureValide, libelle: "Doublon" });
  const casse = fautif(lectureValide, { nom: "lire_casse", schema: z.object({ a: z.string().optional() }) }) as OutilChat;
  const liste: OutilChat[] = [lectureValide, ecritureValide, doublon, casse];

  it("écarte les outils fautifs et les noms en double, en le journalisant", () => {
    expect(outilsExposes(liste)).toEqual([lectureValide]);
    expect(erreurConsole).toHaveBeenCalled();
  });

  it("trouverOutil : inconnu, en double ou fautif = introuvable", () => {
    expect(trouverOutil("lire_exemple", liste)).toBe(lectureValide);
    expect(trouverOutil("creer_exemple", liste)).toBeUndefined();
    expect(trouverOutil("lire_casse", liste)).toBeUndefined();
    expect(trouverOutil("outil_inexistant", liste)).toBeUndefined();
    expect(trouverOutil("", liste)).toBeUndefined();
  });

  it("outilsPourApi : format de l'API, outils exposés seulement", () => {
    const api = outilsPourApi([lectureValide, ecritureValide, casse]);
    expect(api.map((o) => o.function.name)).toEqual(["lire_exemple", "creer_exemple"]);
    expect(api[1]).toEqual({
      type: "function",
      function: {
        name: "creer_exemple",
        description: "Crée un objet d'exemple.",
        strict: true,
        parameters: {
          type: "object",
          properties: { siteId: { type: "string" }, titre: { type: "string", description: "Longueur : 200 caractères au plus." } },
          required: ["siteId", "titre"],
          additionalProperties: false,
        },
      },
    });
  });
});

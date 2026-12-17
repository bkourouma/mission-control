/**
 * Intégrité du registre : les listes RÉELLES des lots 2, 3 et 4 (ce test doit rester vert quand elles se remplissent), puis
 * des outils fautifs fabriqués ici pour prouver que `verifierIntegrite` détecte chaque défaut. Lot 7 : groupes de chargement
 * (noyau exact, aucune écriture dans le noyau, liste envoyée à l'API triée et stable).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CONFIRMATION_JAMAIS, CONFIRMATION_TOUJOURS, definirOutil, reussite, type OutilChat } from "./contrat";
import { OUTILS_ACTIONS } from "./actions";
import { GROUPE_NOYAU, GROUPES_OUTILS, NOM_CHARGER_OUTILS, NOMS_GROUPES, NOMS_GROUPES_CHARGEABLES, type DefinitionGroupe } from "./groupes";
import { OUTILS_LECTURE } from "./lecture";
import {
  catalogueGroupes,
  groupeDe,
  OUTIL_CHARGER_OUTILS,
  outilsExposes,
  outilsPourApi,
  problemesGroupes,
  problemesOutil,
  tousLesOutils,
  trouverOutil,
  verifierIntegrite,
} from "./registre";
import { OUTILS_DOCUMENTS } from "./documents";
import { OUTILS_TACHES } from "./taches";

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => vi.clearAllMocks());
afterAll(() => erreurConsole.mockRestore());

/** Le noyau attendu, EXACT et trié : toute entrée ou sortie du noyau est une décision du superviseur (coût de chaque appel). */
const NOYAU_ATTENDU = [
  "charger_outils",
  "decrire_donnees",
  "devis_action",
  "interroger_donnees",
  "lire_centre_pilotage",
  "lire_recommandations",
  "lire_vue_ensemble_site",
  "lister_sites",
];

const noms = (api: ReturnType<typeof outilsPourApi>) => api.map((o) => o.function.name);

describe("listes réelles", () => {
  it("aucun problème d'intégrité (registre complet : groupes couverts, charger_outils dans le noyau)", () => {
    expect(verifierIntegrite()).toEqual([]);
  });

  it("tous les outils sont exposés, trouvables et convertibles pour l'API (tous groupes chargés)", () => {
    const outils = tousLesOutils();
    expect(outils).toHaveLength(OUTILS_LECTURE.length + OUTILS_ACTIONS.length + OUTILS_TACHES.length + OUTILS_DOCUMENTS.length + 1);
    expect(outils).toContain(OUTIL_CHARGER_OUTILS);
    expect(outilsExposes()).toHaveLength(outils.length);
    expect(outilsPourApi(undefined, NOMS_GROUPES)).toHaveLength(outils.length);
    for (const outil of outils) expect(trouverOutil(outil.nom)).toBe(outil);
    expect(erreurConsole).not.toHaveBeenCalled();
  });

  it("chaque dossier respecte son genre (lecture : LECTURE seulement)", () => {
    for (const outil of OUTILS_LECTURE) expect(outil.genre).toBe("LECTURE");
  });

  it("tous les outils réels ont un groupe valide, et groupeDe le retrouve", () => {
    for (const outil of tousLesOutils()) {
      expect(NOMS_GROUPES, outil.nom).toContain(outil.groupe);
      expect(groupeDe(outil.nom)).toBe(outil.groupe);
    }
  });

  it("noms de groupes uniques, noyau seul toujours chargé", () => {
    expect(new Set(NOMS_GROUPES).size).toBe(GROUPES_OUTILS.length);
    expect(problemesGroupes()).toEqual([]);
    expect(GROUPES_OUTILS.filter((g) => g.toujoursCharge).map((g) => g.nom)).toEqual([GROUPE_NOYAU]);
  });

  it("noyau = liste exacte attendue, uniquement des LECTURE (aucune ECRITURE)", () => {
    const noyau = tousLesOutils().filter((o) => o.groupe === GROUPE_NOYAU);
    expect(noyau.map((o) => o.nom).sort()).toEqual(NOYAU_ATTENDU);
    for (const o of noyau) expect(o.genre, o.nom).toBe("LECTURE");
    expect(noyau.some((o) => o.genre === "ECRITURE")).toBe(false);
    // Par défaut, seul le noyau part à l'API, trié par nom.
    expect(noms(outilsPourApi())).toEqual(NOYAU_ATTENDU);
  });

  it("chaque groupe chargeable contient au moins un outil (catalogue dans l'ordre des groupes, noms triés)", () => {
    const catalogue = catalogueGroupes();
    expect(catalogue.map((g) => g.nom)).toEqual(NOMS_GROUPES);
    for (const g of catalogue) {
      expect(g.outils.length, g.nom).toBeGreaterThan(0);
      expect([...g.outils]).toEqual([...g.outils].sort());
    }
    expect(catalogue.find((g) => g.nom === GROUPE_NOYAU)!.outils).toEqual(NOYAU_ATTENDU);
    expect(catalogue.reduce((n, g) => n + g.outils.length, 0)).toBe(tousLesOutils().length);
  });

  it("groupeDe : nom inconnu ou vide = undefined", () => {
    expect(groupeDe("outil_inexistant")).toBeUndefined();
    expect(groupeDe("")).toBeUndefined();
    expect(groupeDe(NOM_CHARGER_OUTILS)).toBe(GROUPE_NOYAU);
  });
});

describe("outilsPourApi : groupes, tri et stabilité", () => {
  it("trié par nom, quel que soit l'ordre des groupes demandés et des listes sources ; sérialisation identique octet pour octet", () => {
    const groupes = ["suppressions", "positions-mots-cles", "trafic-audit"];
    const a = JSON.stringify(outilsPourApi(undefined, groupes));
    const b = JSON.stringify(outilsPourApi(undefined, [...groupes].reverse()));
    const c = JSON.stringify(outilsPourApi([...tousLesOutils()].reverse(), new Set(groupes)));
    const d = JSON.stringify(outilsPourApi(undefined, [...groupes, "trafic-audit", GROUPE_NOYAU]));
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(d).toBe(a);
    expect(JSON.stringify(outilsPourApi(undefined, groupes))).toBe(a);
    const liste = noms(outilsPourApi(undefined, groupes));
    expect(liste).toEqual([...liste].sort());
    expect(JSON.stringify(outilsPourApi())).toBe(JSON.stringify(outilsPourApi([...tousLesOutils()].reverse())));
  });

  it("ajoute des outils seulement quand leur groupe est chargé ; groupes inconnus ignorés", () => {
    const noyau = noms(outilsPourApi());
    expect(noyau).not.toContain("lire_positions");
    expect(noms(outilsPourApi(undefined, ["inconnu", "LIRE"]))).toEqual(noyau);
    for (const groupe of NOMS_GROUPES_CHARGEABLES) {
      const avec = noms(outilsPourApi(undefined, [groupe]));
      const ajoutes = avec.filter((n) => !noyau.includes(n));
      expect(ajoutes.length, groupe).toBeGreaterThan(0);
      for (const n of ajoutes) expect(groupeDe(n), n).toBe(groupe);
      expect(noyau.every((n) => avec.includes(n))).toBe(true);
    }
    expect(noms(outilsPourApi(undefined, ["positions-mots-cles"]))).toContain("lire_positions");
  });
});

// ── Outils fabriqués ──────────────────────────────────────────

const lectureValide = definirOutil({
  nom: "lire_exemple",
  groupe: "noyau",
  libelle: "Lecture d'exemple",
  description: "Lit des données d'exemple.",
  genre: "LECTURE",
  schema: z.object({ siteId: z.string().nullable() }),
  executer: () => reussite({ lu: true }, "lu"),
});

const ecritureValide = definirOutil({
  nom: "creer_exemple",
  groupe: "recommandations",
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
    ["groupe manquant", fautif(lectureValide, { groupe: undefined }), /« groupe » manquant/],
    ["groupe inconnu", fautif(lectureValide, { groupe: "divers" }), /groupe inconnu/],
    ["groupe en majuscules", fautif(lectureValide, { groupe: "NOYAU" }), /groupe inconnu/],
    ["écriture dans le noyau", fautif(ecritureValide, { groupe: "noyau" }), /le noyau ne contient aucune écriture/],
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

  it("groupes : doublon de nom, noyau absent ou chargeable, autre groupe toujours chargé", () => {
    const g = (nom: string, toujoursCharge = false): DefinitionGroupe => ({ nom, libelle: nom, toujoursCharge });
    expect(verifierIntegrite([lectureValide], { groupes: [g("noyau", true), g("a"), g("a")] })).toEqual(["groupe en double : « a » (2 définitions)"]);
    expect(problemesGroupes([g("a")])).toEqual(["groupe « noyau » absent"]);
    expect(problemesGroupes([g("noyau")])).toEqual(["le groupe « noyau » doit être toujours chargé"]);
    expect(problemesGroupes([g("noyau", true), g("b", true)])).toEqual(["seul le groupe « noyau » est toujours chargé"]);
  });

  it("registre complet : groupe chargeable sans outil, charger_outils absent ou hors du noyau", () => {
    const sansCharger = verifierIntegrite([lectureValide, ecritureValide], { registreComplet: true });
    for (const groupe of NOMS_GROUPES_CHARGEABLES.filter((n) => n !== "recommandations")) {
      expect(sansCharger).toContain(`groupe « ${groupe} » sans aucun outil`);
    }
    expect(sansCharger).not.toContain("groupe « recommandations » sans aucun outil");
    expect(sansCharger).toContain("le noyau doit contenir « charger_outils »");

    const chargerDeplace = fautif(OUTIL_CHARGER_OUTILS, { groupe: "suppressions" });
    expect(verifierIntegrite([...tousLesOutils().filter((o) => o !== OUTIL_CHARGER_OUTILS), chargerDeplace], { registreComplet: true })).toContain(
      "« charger_outils » doit être dans le groupe « noyau »",
    );
    // Liste partielle (test) : pas d'exigence de couverture.
    expect(verifierIntegrite([lectureValide, ecritureValide])).toEqual([]);
  });

  it("une écriture glissée dans le noyau du registre réel fait échouer l'intégrité et n'est pas exposée", () => {
    const intruse = definirOutil({ ...ecritureValide, nom: "ecrire_intruse", groupe: "noyau" });
    const liste = [...tousLesOutils(), intruse];
    expect(verifierIntegrite(liste, { registreComplet: true }).some((p) => /ecrire_intruse.*le noyau ne contient aucune écriture/.test(p))).toBe(true);
    expect(outilsExposes(liste)).not.toContain(intruse);
    expect(trouverOutil("ecrire_intruse", liste)).toBeUndefined();
    expect(noms(outilsPourApi(liste))).not.toContain("ecrire_intruse");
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

  it("trouverOutil : inconnu, en double ou fautif = introuvable ; groupeDe : doublon = undefined", () => {
    expect(trouverOutil("lire_exemple", liste)).toBe(lectureValide);
    expect(trouverOutil("creer_exemple", liste)).toBeUndefined();
    expect(trouverOutil("lire_casse", liste)).toBeUndefined();
    expect(trouverOutil("outil_inexistant", liste)).toBeUndefined();
    expect(trouverOutil("", liste)).toBeUndefined();
    expect(groupeDe("lire_exemple", liste)).toBe("noyau");
    expect(groupeDe("creer_exemple", liste)).toBeUndefined();
  });

  it("trouverOutil ne dépend pas des groupes : un outil hors noyau est trouvable", () => {
    expect(trouverOutil("creer_exemple", [lectureValide, ecritureValide])).toBe(ecritureValide);
  });

  it("outilsPourApi : format de l'API, outils exposés seulement, groupes demandés seulement, triés par nom", () => {
    expect(noms(outilsPourApi([lectureValide, ecritureValide, casse]))).toEqual(["lire_exemple"]);
    const api = outilsPourApi([lectureValide, ecritureValide, casse], ["recommandations"]);
    expect(noms(api)).toEqual(["creer_exemple", "lire_exemple"]);
    expect(api[0]).toEqual({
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

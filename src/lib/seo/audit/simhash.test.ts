import { describe, expect, it } from "vitest";
import { computeSimhash, hammingDistance, isSimhash, simhashBands, simhashWords } from "./simhash";

const LONG =
  "Le référencement naturel regroupe l'ensemble des techniques qui permettent à un site d'apparaître en bonne place dans les résultats des moteurs de recherche. " +
  "Il repose sur trois piliers : le contenu éditorial, la technique du site et la popularité mesurée par les liens entrants. " +
  "Une entreprise ivoirienne qui publie régulièrement des articles utiles, qui soigne la vitesse de ses pages et qui obtient des mentions de sites réputés " +
  "gagne progressivement en visibilité auprès de clients qui cherchent exactement ses services, à Abidjan comme dans le reste du pays. " +
  "Les résultats ne sont jamais immédiats, mais ils s'accumulent mois après mois et deviennent un canal d'acquisition durable et peu coûteux. " +
  "Pour mesurer ces progrès, on suit les positions de quelques dizaines de mots clés, le nombre de visites venant des moteurs, le taux de clics affiché dans la console de recherche " +
  "et surtout le nombre de demandes de devis ou d'appels reçus par l'équipe commerciale, car c'est bien cela qui fait vivre l'entreprise. " +
  "Un rapport mensuel clair, partagé avec la direction, aide à décider où investir le budget suivant : davantage de contenu, une refonte technique ou une campagne de liens. " +
  "Les sites qui tiennent ce rythme pendant un an prennent presque toujours une avance confortable sur leurs concurrents locaux, souvent moins organisés.";

const AUTRE =
  "La recette traditionnelle du poulet braisé demande une marinade d'oignons, de citron, de piment et de gingembre que l'on laisse reposer toute une nuit. " +
  "On le cuit lentement sur des braises vives en le retournant souvent, puis on le sert avec de l'attiéké, des tomates fraîches et une sauce pimentée. " +
  "Dans les maquis d'Abidjan, ce plat se partage entre amis le soir, avec des boissons fraîches, sous les lampions et au rythme de la musique. " +
  "Chaque cuisinier garde son secret pour le mélange d'épices qui donne au poulet sa couleur dorée et son goût inimitable.";

describe("computeSimhash", () => {
  it("renvoie 16 caractères hexadécimaux minuscules", () => {
    const h = computeSimhash(LONG)!;
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(isSimhash(h)).toBe(true);
  });
  it("est déterministe, insensible à la casse et aux espaces", () => {
    expect(computeSimhash(LONG)).toBe(computeSimhash(LONG));
    expect(computeSimhash(LONG.toUpperCase())).toBe(computeSimhash(LONG));
    expect(computeSimhash(`  ${LONG.replace(/ /g, "   ")}\n`)).toBe(computeSimhash(LONG));
  });
  it("null pour un texte sans mot", () => {
    expect(computeSimhash("")).toBeNull();
    expect(computeSimhash("  \n ... !!! ")).toBeNull();
  });
  it("distance 0 pour deux textes identiques", () => {
    expect(hammingDistance(computeSimhash(LONG)!, computeSimhash(LONG)!)).toBe(0);
  });
  it("distance faible (<= 3) quand un seul mot change dans un texte long", () => {
    for (const [from, to] of [["durable", "solide"], ["Abidjan", "Bouaké"], ["clients", "prospects"], ["rythme", "tempo"]]) {
      const base = `${LONG} ${AUTRE} ${LONG.split(". ").reverse().join(". ")}`;
      const modif = base.replace(from, to);
      expect(modif).not.toBe(base);
      const d = hammingDistance(computeSimhash(base)!, computeSimhash(modif)!)!;
      expect(d).toBeLessThanOrEqual(3);
    }
  });
  it("distance grande (> 10) pour deux textes différents", () => {
    expect(hammingDistance(computeSimhash(LONG)!, computeSimhash(AUTRE)!)!).toBeGreaterThan(10);
  });
  it("un texte de un ou deux mots donne une empreinte, différente selon le texte", () => {
    const a = computeSimhash("bonjour")!;
    const b = computeSimhash("bonjour monde")!;
    expect(isSimhash(a)).toBe(true);
    expect(isSimhash(b)).toBe(true);
    expect(a).not.toBe(b);
    expect(computeSimhash("Bonjour")).toBe(a);
  });
  it("conserve les zéros à gauche (toujours 16 caractères)", () => {
    for (const t of ["a", "un deux", "trois mots ici", LONG, AUTRE, "x y z w"]) expect(computeSimhash(t)).toHaveLength(16);
  });
});

describe("hammingDistance", () => {
  it("compte les bits différents", () => {
    expect(hammingDistance("0000000000000000", "ffffffffffffffff")).toBe(64);
    expect(hammingDistance("0000000000000000", "0000000000000001")).toBe(1);
    expect(hammingDistance("8000000000000000", "0000000000000001")).toBe(2);
    expect(hammingDistance("00000000ffffffff", "ffffffff00000000")).toBe(64);
  });
  it("null si le format est invalide", () => {
    expect(hammingDistance("abc", "0000000000000000")).toBeNull();
    expect(hammingDistance("0000000000000000", "ZZZZZZZZZZZZZZZZ")).toBeNull();
    expect(hammingDistance("ABCDEF0123456789", "0000000000000000")).toBeNull(); // majuscules refusées
    expect(hammingDistance("", "")).toBeNull();
  });
});

describe("isSimhash et simhashBands", () => {
  it("isSimhash refuse les valeurs hors format", () => {
    expect(isSimhash("0123456789abcdef")).toBe(true);
    expect(isSimhash("0123456789abcde")).toBe(false);
    expect(isSimhash("0123456789abcdeg")).toBe(false);
    expect(isSimhash(null)).toBe(false);
    expect(isSimhash(12)).toBe(false);
  });
  it("simhashBands découpe en quatre blocs de 4 caractères", () => {
    expect(simhashBands("0123456789abcdef")).toEqual(["0123", "4567", "89ab", "cdef"]);
  });
  it("deux empreintes à distance <= 3 partagent au moins un bloc", () => {
    const a = computeSimhash(LONG)!;
    const b = computeSimhash(LONG.replace("durable", "solide"))!;
    const ba = simhashBands(a);
    const bb = simhashBands(b);
    expect(ba.some((x, i) => x === bb[i])).toBe(true);
  });
});

describe("simhashWords", () => {
  it("découpe en mots minuscules, en gardant apostrophes et traits d'union internes", () => {
    expect(simhashWords("L'agence d'Abidjan, très bien-aimée !")).toEqual(["l'agence", "d'abidjan", "très", "bien-aimée"]);
  });
});

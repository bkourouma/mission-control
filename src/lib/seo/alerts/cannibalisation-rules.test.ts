import { describe, expect, it } from "vitest";
import { alertDetailSchema } from "./types";
import {
  cheminDe,
  estLaCible,
  evaluateCannibalisation,
  evaluerSerieCannibalisation,
  type ChangementCannibalisation,
  type ReleveCannibalisation,
  type SerieCannibalisation,
} from "./cannibalisation-rules";

const CTX = { siteId: "s1", places: 10 };
const CIBLE = "https://exemple.ci/casques";
const AUTRE = "https://exemple.ci/blog/choisir-casque";
const S = ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"] as const;

const releve = (weekStart: string, position: number | null, url: string | null = AUTRE): ReleveCannibalisation => ({ weekStart, position, url });
const sortie = (date: string, positionAvant: number | null, positionApres: number | null, over: Partial<ChangementCannibalisation> = {}): ChangementCannibalisation => ({
  date,
  pageAvant: CIBLE,
  pageApres: AUTRE,
  positionAvant,
  positionApres,
  ...over,
});
const serie = (over: Partial<SerieCannibalisation> = {}): SerieCannibalisation => ({
  keywordId: "k1",
  query: "casque velo ville",
  device: "mobile",
  targetPage: CIBLE,
  // Relevés : avant le changement (cible, position 4), changement en S[2], deux relevés dégradés ensuite.
  releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE)],
  changements: [sortie(S[2], 4, 16)],
  ...over,
});
const eval1 = (s: SerieCannibalisation, ctx = CTX) => evaluerSerieCannibalisation(s, ctx);

describe("cannibalisation : cas sans alerte", () => {
  it("pas de page cible (null, vide, espaces)", () => {
    for (const targetPage of [null, "", "   "]) expect(eval1(serie({ targetPage }))).toBeNull();
  });
  it("pas de changement enregistré", () => {
    expect(eval1(serie({ changements: [] }))).toBeNull();
  });
  it("un seul relevé après le changement : la baisse n'est pas confirmée", () => {
    expect(eval1(serie({ releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE)] }))).toBeNull();
  });
  it("deux relevés dégradés d'exactement N places : pas d'alerte (strictement plus que N)", () => {
    const s = serie({ releves: [releve(S[2], 14, AUTRE), releve(S[3], 14, AUTRE)], changements: [sortie(S[2], 4, 14)] });
    expect(eval1(s)).toBeNull();
  });
  it("deux relevés dégradés de N+1 places : alerte", () => {
    const s = serie({ releves: [releve(S[2], 15, AUTRE), releve(S[3], 15, AUTRE)], changements: [sortie(S[2], 4, 15)] });
    expect(eval1(s)).not.toBeNull();
  });
  it("le premier relevé dégradé mais le second pas : pas d'alerte", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 9, AUTRE)] });
    expect(eval1(s)).toBeNull();
  });
  it("retour à la cible : pas d'alerte (situation rétablie)", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, CIBLE)] });
    expect(eval1(s)).toBeNull();
  });
  it("position rétablie au dernier relevé : pas d'alerte", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 6, AUTRE)] });
    expect(eval1(s)).toBeNull();
  });
  it("passage entre deux pages non cibles : ne compte pas", () => {
    const s = serie({ changements: [sortie(S[2], 4, 16, { pageAvant: "https://exemple.ci/a" })] });
    expect(eval1(s)).toBeNull();
  });
  it("changement vers la cible : ne compte pas", () => {
    const s = serie({ changements: [{ date: S[2], pageAvant: AUTRE, pageApres: CIBLE, positionAvant: 16, positionApres: 4 }] });
    expect(eval1(s)).toBeNull();
  });
  it("URL absente sur un relevé depuis le changement : pas de devinette", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, null)] });
    expect(eval1(s)).toBeNull();
    const s2 = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 20, "  ")] });
    expect(eval1(s2)).toBeNull();
  });
  it("position avant le changement inconnue (hors du top 100) : rien à perdre", () => {
    expect(eval1(serie({ changements: [sortie(S[2], null, 16)] }))).toBeNull();
  });
});

describe("cannibalisation : alerte", () => {
  it("alerte au second relevé, avec libellé prudent et détail conforme au contrat", () => {
    const c = eval1(serie())!;
    expect(c.kind).toBe("cannibalisation");
    expect(c.severity).toBe("warning");
    expect(c.dedupKey).toBe("seo:cannibalisation:s1:k1:mobile:2026-11-30");
    expect(c.subject).toBe("casque velo ville");
    expect(c.title).toBe("Cannibalisation possible sur « casque velo ville » (mobile) : la page classée n'est plus /casques, position 4 vers 18");
    expect(c.title.length).toBeLessThanOrEqual(140);
    expect(c.detail).toMatchObject({ before: 4, after: 18, unit: "place", device: "mobile", keyword: "casque velo ville", page: AUTRE });
    expect(c.detail.note).toContain("Hypothèse à vérifier");
    expect(c.detail.note).toContain("ce n'est pas une preuve de cause");
    expect(c.detail.note).toContain("/casques");
    expect(c.detail.note).toContain("/blog/choisir-casque");
    expect(c.detail.note).toContain(S[2]);
    expect(c.detail.note!.length).toBeLessThanOrEqual(500);
    expect(alertDetailSchema.safeParse(c.detail).success).toBe(true);
  });

  it("critique : perte courante au moins 3 × N, ou position courante nulle", () => {
    expect(eval1(serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 34, AUTRE)] }))!.severity).toBe("critical");
    expect(eval1(serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 33, AUTRE)] }))!.severity).toBe("warning");
    const sansPosition = eval1(serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], null, AUTRE)] }))!;
    expect(sansPosition.severity).toBe("critical");
    expect(sansPosition.detail.after).toBeNull();
    expect(sansPosition.title).toContain("position 4 vers hors du top 100");
  });

  it("non classé = 100 : dégradation comptée même à la position de référence 95", () => {
    const s = serie({ changements: [sortie(S[2], 80, null)], releves: [releve(S[2], null, AUTRE), releve(S[3], null, AUTRE)] });
    expect(eval1(s)).not.toBeNull();
    const proche = serie({ changements: [sortie(S[2], 95, null)], releves: [releve(S[2], null, AUTRE), releve(S[3], null, AUTRE)] });
    expect(eval1(proche)).toBeNull(); // 100 - 95 = 5, pas plus que 10
  });

  it("seuil réglé à 3 ou à 20", () => {
    const s = serie({ releves: [releve(S[2], 9, AUTRE), releve(S[3], 9, AUTRE)], changements: [sortie(S[2], 4, 9)] });
    expect(eval1(s, { ...CTX, places: 3 })).not.toBeNull(); // perte de 5 > 3
    expect(eval1(s, { ...CTX, places: 10 })).toBeNull();
    const grosse = serie(); // pertes de 12 puis 14
    expect(eval1(grosse, { ...CTX, places: 20 })).toBeNull();
    expect(eval1(grosse, { ...CTX, places: 11 })).not.toBeNull();
  });

  it("page cible en chemin relatif ou en adresse absolue, avec paramètres et slash final", () => {
    const relatif = serie({ targetPage: "/casques/" });
    expect(eval1(relatif)).not.toBeNull();
    // La page d'avant est la cible sous une autre forme (www, slash, paramètres) : même page.
    const forme = serie({ targetPage: "/casques", changements: [sortie(S[2], 4, 16, { pageAvant: "https://www.exemple.ci/casques/?utm=1" })] });
    expect(eval1(forme)).not.toBeNull();
    // Relevé qui revient sur la cible, écrite autrement : situation rétablie.
    const retour = serie({ targetPage: "/casques", releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, "https://exemple.ci/casques/")] });
    expect(eval1(retour)).toBeNull();
    // Cible absolue, relevé avec www et http.
    const absolu = serie({ targetPage: "https://exemple.ci/casques", releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, "http://www.exemple.ci/casques/")] });
    expect(eval1(absolu)).toBeNull();
  });

  it("changement vers la cible puis départ : seul le dernier départ compte, avec sa position de référence", () => {
    const s = serie({
      releves: [releve(S[0], 30, AUTRE), releve(S[1], 4, CIBLE), releve(S[2], 20, AUTRE), releve(S[3], 22, AUTRE)],
      changements: [
        { date: S[1], pageAvant: AUTRE, pageApres: CIBLE, positionAvant: 30, positionApres: 4 },
        sortie(S[2], 4, 20),
      ],
    });
    const c = eval1(s)!;
    expect(c.dedupKey).toContain(S[2]);
    expect(c.detail.before).toBe(4);
  });

  it("deux départs successifs de la cible : le plus récent l'emporte", () => {
    const s = serie({
      releves: [releve(S[1], 5, CIBLE), releve(S[2], 5, AUTRE), releve(S[3], 6, CIBLE), releve(S[4], 30, AUTRE)],
      changements: [sortie(S[1], 5, 5), { date: S[3], pageAvant: AUTRE, pageApres: CIBLE, positionAvant: 5, positionApres: 6 }, sortie(S[4], 6, 30)],
    });
    // Un seul relevé après le dernier départ (S[4]) : pas encore confirmé.
    expect(eval1(s)).toBeNull();
  });

  it("clé stable d'une semaine à l'autre : la situation qui dure garde sa clé", () => {
    const base = serie();
    const semaine1 = eval1(base)!;
    const semaine2 = eval1({ ...base, releves: [...base.releves, releve(S[4], 25, AUTRE)] })!;
    expect(semaine2.dedupKey).toBe(semaine1.dedupKey);
    expect(semaine2.detail.after).toBe(25);
  });

  it("un autre changement de page = une autre clé", () => {
    const a = eval1(serie())!;
    const b = eval1(serie({ releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE)], changements: [sortie(S[2], 4, 16, { pageApres: "https://exemple.ci/autre" })] }))!;
    expect(b.dedupKey).toBe(a.dedupKey); // même semaine de changement, même situation
    const decale = eval1(serie({ releves: [releve(S[3], 16, AUTRE), releve(S[4], 18, AUTRE)], changements: [sortie(S[3], 4, 16)] }))!;
    expect(decale.dedupKey).not.toBe(a.dedupKey);
  });

  it("résolution : rétabli (retour à la cible) = plus de candidat, la clé n'est plus produite", () => {
    const actif = serie();
    expect(evaluateCannibalisation([actif], CTX)).toHaveLength(1);
    const retabli = { ...actif, releves: [...actif.releves, releve(S[4], 4, CIBLE)] };
    expect(evaluateCannibalisation([retabli], CTX)).toHaveLength(0);
  });

  it("titre limité à 140 caractères même avec un mot-clé et des chemins très longs", () => {
    const longue = "x".repeat(300);
    const c = eval1(serie({ query: longue, targetPage: `/${"p".repeat(200)}`, changements: [sortie(S[2], 4, 16, { pageAvant: `https://exemple.ci/${"p".repeat(200)}` })] }))!;
    expect(c.title.length).toBeLessThanOrEqual(140);
    expect(alertDetailSchema.safeParse(c.detail).success).toBe(true);
  });

  it("plusieurs séries : tri par mot-clé puis appareil, séries indépendantes", () => {
    const out = evaluateCannibalisation(
      [serie({ query: "b", keywordId: "kb" }), serie({ query: "a", keywordId: "ka", device: "mobile" }), serie({ query: "a", keywordId: "ka", device: "desktop" }), serie({ query: "c", keywordId: "kc", targetPage: null })],
      CTX,
    );
    expect(out.map((c) => `${c.subject}:${c.detail.device}`)).toEqual(["a:desktop", "a:mobile", "b:mobile"]);
  });
});

describe("outils d'adresses", () => {
  it("cheminDe : sans paramètres, sans fragment, sans slash final", () => {
    expect(cheminDe("https://exemple.ci/a/b/?x=1#f")).toBe("/a/b");
    expect(cheminDe("https://exemple.ci")).toBe("/");
    expect(cheminDe("/a/b/?x=1")).toBe("/a/b");
  });
  it("estLaCible : URL absente jamais la cible", () => {
    expect(estLaCible(null, "/a")).toBe(false);
    expect(estLaCible("", "/a")).toBe(false);
    expect(estLaCible("https://exemple.ci/a/", "/a")).toBe(true);
    expect(estLaCible("https://exemple.ci/ab", "/a")).toBe(false);
    expect(estLaCible("https://exemple.ci/a", "exemple.ci/a")).toBe(true);
    // Changement de domaine : une cible enregistrée sous l'ancienne adresse du site reste la cible sous la nouvelle.
    expect(estLaCible("https://cliniquepro.cloud/tarifs", "https://cliniquepro-web.allianceconsultants.net/tarifs")).toBe(true);
    expect(estLaCible("https://cliniquepro.cloud/contact", "https://cliniquepro-web.allianceconsultants.net/tarifs")).toBe(false);
  });
});

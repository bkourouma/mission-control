import { describe, expect, it } from "vitest";
import { comparerTop10, resumerComparaison, trouverRelevePrecedent, type ComparableTop10 } from "@/lib/seo/serp-historique/comparaison";
import type { BlocSerp, NiveauDetailTop10, ReleveTop10, ResultatTop10 } from "@/lib/seo/serp-historique/types";

/** Résultat avec URL « https://<domaine>/<chemin> » par défaut. */
const res = (position: number, domaine: string, chemin: string | null = `p${position}`, titre: string | null = `T ${domaine} ${chemin ?? ""}`): ResultatTop10 => ({
  position,
  domaine,
  url: chemin === null ? null : `https://${domaine}/${chemin}`,
  titre,
  extrait: null,
  rangAbsolu: position,
});

const bloc = (type: BlocSerp["type"], domaines: string[] = [], rang: number | null = 1): BlocSerp => ({ type, rang, domaines });

const releve = (top10: ResultatTop10[], blocs: BlocSerp[] = [], detail: NiveauDetailTop10 = "complet"): ComparableTop10 => ({ detail, top10, blocs });

describe("comparerTop10 : résultats", () => {
  it("entrées identiques : aucun changement, stables = n", () => {
    const top = [res(1, "a.com"), res(2, "b.com"), res(3, "c.com")];
    const c = comparerTop10(releve(top), releve(top));
    expect(c.entrees).toEqual([]);
    expect(c.sorties).toEqual([]);
    expect(c.gagnantes).toEqual([]);
    expect(c.perdantes).toEqual([]);
    expect(c.stables).toBe(3);
    expect(c.blocsNouveaux).toEqual([]);
    expect(c.blocsDisparus).toEqual([]);
    expect(c.occupantsBlocs).toEqual([]);
    expect(c.comparaisonPartielle).toBe(false);
    expect(c.detail).toEqual({ avant: "complet", apres: "complet" });
  });

  it("relevés vides des deux côtés", () => {
    const c = comparerTop10(releve([]), releve([]));
    expect(c).toEqual({
      entrees: [],
      sorties: [],
      gagnantes: [],
      perdantes: [],
      stables: 0,
      blocsNouveaux: [],
      blocsDisparus: [],
      occupantsBlocs: [],
      detail: { avant: "complet", apres: "complet" },
      comparaisonPartielle: false,
    });
  });

  it("avant vide : tout est entrée, triée par position", () => {
    const c = comparerTop10(releve([]), releve([res(2, "b.com"), res(1, "a.com")]));
    expect(c.entrees.map((e) => [e.domaine, e.positionApres])).toEqual([["a.com", 1], ["b.com", 2]]);
    expect(c.sorties).toEqual([]);
    expect(c.stables).toBe(0);
  });

  it("après vide : tout est sortie, avec positionAvant", () => {
    const c = comparerTop10(releve([res(2, "b.com"), res(1, "a.com")]), releve([]));
    expect(c.sorties.map((s) => [s.domaine, s.positionAvant])).toEqual([["a.com", 1], ["b.com", 2]]);
    expect(c.entrees).toEqual([]);
  });

  it("entrée : le résultat d'après est conservé avec positionApres", () => {
    const nouveau = res(4, "neuf.com");
    const c = comparerTop10(releve([res(1, "a.com")]), releve([res(1, "a.com"), nouveau]));
    expect(c.entrees).toEqual([{ ...nouveau, positionApres: 4 }]);
    expect(c.stables).toBe(1);
  });

  it("sortie : le résultat d'avant est conservé avec positionAvant", () => {
    const parti = res(3, "parti.com");
    const c = comparerTop10(releve([res(1, "a.com"), parti]), releve([res(1, "a.com")]));
    expect(c.sorties).toEqual([{ ...parti, positionAvant: 3 }]);
  });

  it("gagnantes : triées par gain décroissant puis position d'après", () => {
    const avant = releve([res(1, "a.com"), res(2, "b.com"), res(5, "c.com"), res(6, "d.com"), res(7, "e.com")]);
    // c : 5 -> 3 (gain 2), d : 6 -> 2... on construit des gains 4, 2, 2
    const apres = releve([res(1, "e.com", "p7"), res(2, "d.com", "p6"), res(3, "c.com", "p5"), res(4, "b.com", "p2"), res(5, "a.com", "p1")]);
    const c = comparerTop10(avant, apres);
    // e : 7 -> 1 (gain 6), d : 6 -> 2 (gain 4), c : 5 -> 3 (gain 2)
    expect(c.gagnantes.map((g) => [g.domaine, g.de, g.a, g.gain])).toEqual([
      ["e.com", 7, 1, 6],
      ["d.com", 6, 2, 4],
      ["c.com", 5, 3, 2],
    ]);
    // perdantes : b 2 -> 4 (perte 2), a 1 -> 5 (perte 4)
    expect(c.perdantes.map((p) => [p.domaine, p.de, p.a, p.perte])).toEqual([
      ["a.com", 1, 5, 4],
      ["b.com", 2, 4, 2],
    ]);
    expect(c.stables).toBe(0);
  });

  it("gain égal : départage par position d'après ; perte égale : par position d'avant", () => {
    const avant = releve([res(3, "a.com"), res(4, "b.com"), res(1, "c.com"), res(2, "d.com")]);
    const apres = releve([res(1, "a.com", "p3"), res(2, "b.com", "p4"), res(3, "c.com", "p1"), res(4, "d.com", "p2")]);
    const c = comparerTop10(avant, apres);
    expect(c.gagnantes.map((g) => [g.domaine, g.gain])).toEqual([["a.com", 2], ["b.com", 2]]);
    expect(c.perdantes.map((p) => [p.domaine, p.perte])).toEqual([["c.com", 2], ["d.com", 2]]);
  });

  it("stables et mouvements mélangés", () => {
    const avant = releve([res(1, "a.com"), res(2, "b.com"), res(3, "c.com")]);
    const apres = releve([res(1, "a.com"), res(2, "c.com", "p3"), res(3, "b.com", "p2")]);
    const c = comparerTop10(avant, apres);
    expect(c.stables).toBe(1);
    expect(c.gagnantes).toHaveLength(1);
    expect(c.perdantes).toHaveLength(1);
  });

  it("le titre vient d'après, sinon d'avant", () => {
    const avant = releve([res(2, "a.com", "p", "Titre avant"), res(3, "b.com", "q", "Titre B avant")]);
    const apres = releve([res(1, "a.com", "p", "Titre après"), res(2, "b.com", "q", null)]);
    const c = comparerTop10(avant, apres);
    const parDomaine = Object.fromEntries(c.gagnantes.map((g) => [g.domaine, g.titre]));
    expect(parDomaine["a.com"]).toBe("Titre après");
    expect(parDomaine["b.com"]).toBe("Titre B avant");
  });

  it("url et domaine d'un mouvement sont renseignés", () => {
    const c = comparerTop10(releve([res(5, "a.com", "x")]), releve([res(2, "a.com", "x")]));
    expect(c.gagnantes[0]).toMatchObject({ url: "https://a.com/x", domaine: "a.com", de: 5, a: 2, gain: 3 });
  });
});

describe("comparerTop10 : appariement des URL", () => {
  it("URL avec/sans www, slash final, fragment, http/https : même résultat", () => {
    const avant = releve([
      { ...res(1, "a.com"), url: "https://www.a.com/page/" },
      { ...res(2, "b.com"), url: "http://b.com/x#haut" },
    ]);
    const apres = releve([
      { ...res(1, "a.com"), url: "https://a.com/page" },
      { ...res(2, "b.com"), url: "https://www.b.com/x" },
    ]);
    const c = comparerTop10(avant, apres);
    expect(c.stables).toBe(2);
    expect(c.entrees).toEqual([]);
    expect(c.sorties).toEqual([]);
  });

  it("la requête distingue deux URL", () => {
    const avant = releve([{ ...res(1, "a.com"), url: "https://a.com/p?id=1" }]);
    const apres = releve([{ ...res(1, "a.com"), url: "https://a.com/p?id=2" }]);
    const c = comparerTop10(avant, apres);
    expect(c.entrees).toHaveLength(1);
    expect(c.sorties).toHaveLength(1);
    expect(c.stables).toBe(0);
  });

  it("même domaine, deux URL dans le top 10 : deux entrées distinctes", () => {
    const avant = releve([res(1, "a.com", "un"), res(2, "a.com", "deux"), res(3, "b.com")]);
    const apres = releve([res(1, "a.com", "deux"), res(2, "a.com", "un"), res(3, "b.com")]);
    const c = comparerTop10(avant, apres);
    expect(c.entrees).toEqual([]);
    expect(c.sorties).toEqual([]);
    expect(c.gagnantes).toHaveLength(1);
    expect(c.gagnantes[0]).toMatchObject({ url: "https://a.com/deux", de: 2, a: 1, gain: 1 });
    expect(c.perdantes[0]).toMatchObject({ url: "https://a.com/un", de: 1, a: 2, perte: 1 });
    expect(c.stables).toBe(1);
  });

  it("même domaine, une des deux URL change de page : une entrée et une sortie, pas de repli sur le domaine", () => {
    const avant = releve([res(1, "a.com", "un"), res(2, "a.com", "deux")]);
    const apres = releve([res(1, "a.com", "un"), res(2, "a.com", "trois")]);
    const c = comparerTop10(avant, apres);
    expect(c.stables).toBe(1);
    expect(c.entrees.map((e) => e.url)).toEqual(["https://a.com/trois"]);
    expect(c.sorties.map((s) => s.url)).toEqual(["https://a.com/deux"]);
  });

  it("même URL deux fois (doublon) : appariées dans l'ordre des positions", () => {
    const avant = releve([res(1, "a.com", "x"), res(4, "a.com", "x")]);
    const apres = releve([res(2, "a.com", "x"), res(3, "a.com", "x")]);
    const c = comparerTop10(avant, apres);
    // 1 -> 2 (perte 1) et 4 -> 3 (gain 1)
    expect(c.perdantes[0]).toMatchObject({ de: 1, a: 2, perte: 1 });
    expect(c.gagnantes[0]).toMatchObject({ de: 4, a: 3, gain: 1 });
    expect(c.entrees).toEqual([]);
    expect(c.sorties).toEqual([]);
  });

  it("doublons de position : tri stable, aucune exception", () => {
    const avant = releve([res(1, "a.com"), res(1, "b.com")]);
    const apres = releve([res(1, "b.com", "p1"), res(1, "a.com", "p1")]);
    const c = comparerTop10(avant, apres);
    expect(c.stables).toBe(2);
  });

  it("sans URL des deux côtés : appariement par domaine", () => {
    const c = comparerTop10(releve([res(3, "a.com", null)]), releve([res(1, "a.com", null)]));
    expect(c.gagnantes).toHaveLength(1);
    expect(c.gagnantes[0]).toMatchObject({ url: null, domaine: "a.com", gain: 2 });
    expect(c.entrees).toEqual([]);
  });

  it("URL d'un côté seulement, une seule entrée de ce domaine de chaque côté : repli sur le domaine", () => {
    const c = comparerTop10(releve([res(4, "a.com", "page")]), releve([res(2, "a.com", null)]));
    expect(c.entrees).toEqual([]);
    expect(c.sorties).toEqual([]);
    expect(c.gagnantes[0]).toMatchObject({ domaine: "a.com", url: "https://a.com/page", de: 4, a: 2 });
  });

  it("repli sur le domaine dans l'autre sens (sans URL avant, URL après)", () => {
    const c = comparerTop10(releve([res(2, "a.com", null)]), releve([res(4, "a.com", "page")]));
    expect(c.perdantes[0]).toMatchObject({ domaine: "a.com", url: "https://a.com/page", perte: 2 });
  });

  it("repli refusé s'il y a plusieurs candidats du même domaine (prudence)", () => {
    const avant = releve([res(1, "a.com", "un"), res(2, "a.com", "deux")]);
    const apres = releve([res(1, "a.com", null)]);
    const c = comparerTop10(avant, apres);
    expect(c.entrees).toHaveLength(1);
    expect(c.sorties).toHaveLength(2);
    expect(c.stables).toBe(0);
  });

  it("deux URL différentes d'un même domaine, une seule de chaque côté : pas de repli (deux pages distinctes)", () => {
    const c = comparerTop10(releve([res(1, "a.com", "un")]), releve([res(1, "a.com", "deux")]));
    expect(c.entrees).toHaveLength(1);
    expect(c.sorties).toHaveLength(1);
  });

  it("URL vide ou blanche traitée comme absente", () => {
    const c = comparerTop10(releve([{ ...res(2, "a.com"), url: "   " }]), releve([res(1, "a.com", null)]));
    expect(c.gagnantes).toHaveLength(1);
    expect(c.entrees).toEqual([]);
  });
});

describe("comparerTop10 : blocs", () => {
  it("nouveau bloc et bloc disparu, comparés par type (jamais par rang)", () => {
    const avant = releve([], [bloc("images", [], 2), bloc("video", ["youtube.com"], 5)]);
    const apres = releve([], [bloc("images", [], 7), bloc("ai_overview", ["a.com", "b.com"], 1)]);
    const c = comparerTop10(avant, apres);
    expect(c.blocsNouveaux).toEqual([{ type: "ai_overview", libelle: "AI Overview", domaines: ["a.com", "b.com"] }]);
    expect(c.blocsDisparus).toEqual([{ type: "video", libelle: "Vidéos", domaines: ["youtube.com"] }]);
    expect(c.occupantsBlocs).toEqual([]);
  });

  it("un changement de rang seul n'est pas un changement", () => {
    const c = comparerTop10(releve([], [bloc("images", [], 1)]), releve([], [bloc("images", [], 9)]));
    expect(c.blocsNouveaux).toEqual([]);
    expect(c.blocsDisparus).toEqual([]);
    expect(c.occupantsBlocs).toEqual([]);
  });

  it("plusieurs blocs du même type : domaines fusionnés sans doublon", () => {
    const apres = releve([], [bloc("video", ["a.com"], 1), bloc("video", ["a.com", "b.com"], 4)]);
    const c = comparerTop10(releve([]), apres);
    expect(c.blocsNouveaux).toEqual([{ type: "video", libelle: "Vidéos", domaines: ["a.com", "b.com"] }]);
  });

  it("occupants d'un bloc présent des deux côtés : entrants et sortants", () => {
    const avant = releve([], [bloc("local_pack", ["a.com", "b.com"])]);
    const apres = releve([], [bloc("local_pack", ["b.com", "c.com"])]);
    const c = comparerTop10(avant, apres);
    expect(c.occupantsBlocs).toEqual([{ type: "local_pack", libelle: "Pack local", entrants: ["c.com"], sortants: ["a.com"] }]);
    expect(c.blocsNouveaux).toEqual([]);
  });

  it("mêmes occupants (ordre différent) : aucun changement d'occupants", () => {
    const c = comparerTop10(releve([], [bloc("local_pack", ["a.com", "b.com"])]), releve([], [bloc("local_pack", ["b.com", "a.com"])]));
    expect(c.occupantsBlocs).toEqual([]);
  });

  it("aucun domaine des deux côtés : pas d'entrée d'occupants", () => {
    const c = comparerTop10(releve([], [bloc("images")]), releve([], [bloc("images")]));
    expect(c.occupantsBlocs).toEqual([]);
  });

  it("occupants entièrement renouvelés entre deux relevés complets", () => {
    const c = comparerTop10(releve([], [bloc("video", ["a.com"])]), releve([], [bloc("video")]));
    expect(c.occupantsBlocs).toEqual([{ type: "video", libelle: "Vidéos", entrants: [], sortants: ["a.com"] }]);
  });
});

describe("comparerTop10 : relevé réduit et complet", () => {
  const complet = (top10: ResultatTop10[], blocs: BlocSerp[] = []) => releve(top10, blocs, "complet");
  const reduit = (top10: ResultatTop10[], blocs: BlocSerp[] = []) =>
    releve(
      top10.map((r) => ({ ...r, titre: null, extrait: null })),
      blocs.map((b) => ({ ...b, rang: null })),
      "reduit",
    );

  it("réduit avant, complet après : partielle, titres pris du côté complet", () => {
    const top = [res(1, "a.com", "x", "Titre complet")];
    const c = comparerTop10(reduit([res(3, "a.com", "x")]), complet(top));
    expect(c.comparaisonPartielle).toBe(true);
    expect(c.detail).toEqual({ avant: "reduit", apres: "complet" });
    expect(c.gagnantes[0]).toMatchObject({ titre: "Titre complet", gain: 2 });
  });

  it("complet avant, réduit après : titre repris d'avant", () => {
    const c = comparerTop10(complet([res(1, "a.com", "x", "Titre complet")]), reduit([res(3, "a.com", "x")]));
    expect(c.comparaisonPartielle).toBe(true);
    expect(c.detail).toEqual({ avant: "complet", apres: "reduit" });
    expect(c.perdantes[0]).toMatchObject({ titre: "Titre complet", perte: 2 });
  });

  it("deux relevés réduits : partielle, titre null", () => {
    const c = comparerTop10(reduit([res(3, "a.com", "x")]), reduit([res(1, "a.com", "x")]));
    expect(c.comparaisonPartielle).toBe(true);
    expect(c.gagnantes[0]!.titre).toBeNull();
  });

  it("blocs : comparaison par type valable malgré les rangs null", () => {
    const c = comparerTop10(reduit([], [bloc("images")]), complet([], [bloc("images", [], 4), bloc("video", ["y.com"], 6)]));
    expect(c.blocsNouveaux.map((b) => b.type)).toEqual(["video"]);
    expect(c.blocsDisparus).toEqual([]);
  });

  it("blocs : domaines inconnus d'un côté réduit, pas de conclusion sur les occupants", () => {
    const c = comparerTop10(reduit([], [bloc("local_pack")]), complet([], [bloc("local_pack", ["a.com", "b.com"])]));
    expect(c.occupantsBlocs).toEqual([]);
    const c2 = comparerTop10(complet([], [bloc("local_pack", ["a.com"])]), reduit([], [bloc("local_pack")]));
    expect(c2.occupantsBlocs).toEqual([]);
  });

  it("blocs : domaines connus des deux côtés d'un relevé réduit comparés normalement", () => {
    const c = comparerTop10(reduit([], [bloc("local_pack", ["a.com"])]), complet([], [bloc("local_pack", ["b.com"])]));
    expect(c.occupantsBlocs).toEqual([{ type: "local_pack", libelle: "Pack local", entrants: ["b.com"], sortants: ["a.com"] }]);
  });
});

describe("comparerTop10 : immuabilité", () => {
  it("ne modifie pas les entrées", () => {
    const avant = releve([res(3, "a.com"), res(1, "b.com")], [bloc("video", ["x.com"])]);
    const apres = releve([res(2, "a.com", "p3"), res(1, "c.com")], [bloc("video", ["y.com"]), bloc("images")]);
    const copieAvant = JSON.parse(JSON.stringify(avant));
    const copieApres = JSON.parse(JSON.stringify(apres));
    Object.freeze(avant.top10);
    Object.freeze(apres.top10);
    Object.freeze(avant.blocs);
    Object.freeze(apres.blocs);
    expect(() => comparerTop10(avant, apres)).not.toThrow();
    expect(avant).toEqual(copieAvant);
    expect(apres).toEqual(copieApres);
  });

  it("deux appels donnent le même résultat", () => {
    const avant = releve([res(3, "a.com"), res(1, "b.com")]);
    const apres = releve([res(2, "a.com", "p3"), res(1, "c.com")]);
    expect(comparerTop10(avant, apres)).toEqual(comparerTop10(avant, apres));
  });

  it("accepte directement un ReleveTop10", () => {
    const r: ReleveTop10 = {
      date: "2026-12-01T00:00:00.000Z",
      appareil: "desktop",
      codeLieu: 2250,
      positionSite: 3,
      urlSite: null,
      detail: "complet",
      top10: [res(1, "a.com")],
      blocs: [],
    };
    expect(comparerTop10(r, r).stables).toBe(1);
  });
});

describe("resumerComparaison", () => {
  it("aucun changement", () => {
    const top = [res(1, "a.com")];
    expect(resumerComparaison(comparerTop10(releve(top), releve(top)))).toBe("Aucun changement dans le top 10.");
  });

  it("phrase complète avec nouveau bloc et données partielles", () => {
    const avant = releve(
      [res(1, "a.com"), res(2, "b.com"), res(3, "c.com"), res(4, "d.com"), res(5, "e.com"), res(6, "f.com")],
      [],
      "reduit",
    );
    // b, c, d montent ; e descend ; a et f sortent ; deux entrées
    const apres = releve(
      [res(1, "n1.com"), res(2, "n2.com"), res(3, "d.com", "p4"), res(4, "c.com", "p3"), res(5, "b.com", "p2"), res(6, "e.com", "p5")],
      [bloc("ai_overview", ["z.com"])],
    );
    const c = comparerTop10(avant, apres);
    expect(c.entrees).toHaveLength(2);
    expect(c.sorties).toHaveLength(2);
    expect(c.gagnantes).toHaveLength(1); // d : 4 -> 3
    expect(c.perdantes).toHaveLength(3); // c : 3 -> 4, b : 2 -> 5, e : 5 -> 6
    expect(resumerComparaison(c)).toBe("2 entrées, 2 sorties, 1 montée, 3 descentes ; nouveau bloc : AI Overview ; données partielles (relevé réduit)");
  });

  it("singuliers", () => {
    const c = comparerTop10(releve([res(1, "a.com"), res(5, "b.com")]), releve([res(1, "n.com"), res(2, "b.com", "p5")]));
    expect(resumerComparaison(c)).toBe("1 entrée, 1 sortie, 1 montée");
  });

  it("blocs nouveaux et disparus au pluriel", () => {
    const c = comparerTop10(releve([], [bloc("video"), bloc("shopping")]), releve([], [bloc("images"), bloc("paid")]));
    expect(resumerComparaison(c)).toBe("nouveaux blocs : Images, Annonces ; blocs disparus : Vidéos, Shopping");
  });

  it("changement d'occupants seul", () => {
    const c = comparerTop10(releve([], [bloc("local_pack", ["a.com"])]), releve([], [bloc("local_pack", ["b.com"])]));
    expect(resumerComparaison(c)).toBe("occupants modifiés : Pack local");
  });

  it("aucun changement mais relevé réduit : la mention partielle reste visible", () => {
    const top = [res(1, "a.com")];
    const c = comparerTop10(releve(top, [], "reduit"), releve(top));
    expect(resumerComparaison(c)).toBe("Aucun changement dans le top 10 ; données partielles (relevé réduit).");
  });
});

describe("trouverRelevePrecedent", () => {
  const mk = (date: string, appareil: ReleveTop10["appareil"], codeLieu: number): ReleveTop10 => ({
    date,
    appareil,
    codeLieu,
    positionSite: null,
    urlSite: null,
    detail: "complet",
    top10: [],
    blocs: [],
  });

  it("renvoie le plus proche relevé plus ancien de même appareil et même lieu", () => {
    const releves = [
      mk("2026-12-10", "desktop", 2250),
      mk("2026-12-09", "mobile", 2250),
      mk("2026-12-08", "desktop", 1000),
      mk("2026-12-07", "desktop", 2250),
      mk("2026-12-06", "desktop", 2250),
    ];
    expect(trouverRelevePrecedent(releves, 0)).toBe(releves[3]);
    expect(trouverRelevePrecedent(releves, 3)).toBe(releves[4]);
  });

  it("null quand il n'y en a pas de plus ancien", () => {
    const releves = [mk("2026-12-10", "desktop", 2250), mk("2026-12-09", "mobile", 2250)];
    expect(trouverRelevePrecedent(releves, 0)).toBeNull();
    expect(trouverRelevePrecedent(releves, 1)).toBeNull();
  });

  it("ignore les relevés plus récents (index inférieur)", () => {
    const releves = [mk("2026-12-10", "desktop", 2250), mk("2026-12-09", "desktop", 2250)];
    expect(trouverRelevePrecedent(releves, 1)).toBeNull();
  });

  it("liste vide, index négatif ou hors bornes : null", () => {
    expect(trouverRelevePrecedent([], 0)).toBeNull();
    const releves = [mk("2026-12-10", "desktop", 2250)];
    expect(trouverRelevePrecedent(releves, -1)).toBeNull();
    expect(trouverRelevePrecedent(releves, 5)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { alertDetailSchema, cannibalisationKey } from "./types";
import type { OpenAlertRef } from "./eval-types";
import {
  cannibalisationHoldOf,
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
const S = ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"] as const;

const releve = (weekStart: string, position: number | null, url: string | null = AUTRE, over: Partial<ReleveCannibalisation> = {}): ReleveCannibalisation => ({
  weekStart,
  position,
  url,
  ...over,
});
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
  it("un seul relevé sur une mauvaise page : pas d'alerte (exige >= 2 relevés OK consécutifs)", () => {
    expect(eval1(serie({ releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE)] }))).toBeNull();
    expect(eval1(serie({ releves: [releve(S[2], 16, AUTRE)], changements: [] }))).toBeNull();
  });
  it("relevé SUSPECT ne compte pas comme relevé OK pour déclencher", () => {
    expect(
      eval1(serie({ releves: [releve(S[2], 16, AUTRE, { status: "OK" }), releve(S[3], 18, AUTRE, { status: "SUSPECT" })], changements: [] })),
    ).toBeNull();
  });
  it("retour à la cible : pas de nouveau candidat", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, CIBLE)] });
    expect(eval1(s)).toBeNull();
  });
  it("changement vers la cible avec relevés sur la cible : aucune alerte", () => {
    const s = serie({
      releves: [releve(S[1], 16, AUTRE), releve(S[2], 4, CIBLE), releve(S[3], 4, CIBLE)],
      changements: [{ date: S[2], pageAvant: AUTRE, pageApres: CIBLE, positionAvant: 16, positionApres: 4 }],
    });
    expect(eval1(s)).toBeNull();
  });
  it("URL absente sur un relevé classé (position non nulle) : pas de devinette", () => {
    const s = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, null)] });
    expect(eval1(s)).toBeNull();
    const s2 = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 20, "  ")] });
    expect(eval1(s2)).toBeNull();
  });
  it("co-classement intra-SERP avec la page cible en 1re position : pas d'alerte", () => {
    const s = serie({
      targetPage: "/gestion-locative-cote-divoire",
      changements: [],
      releves: [
        releve(S[2], 3, "https://immotopia.com/gestion-locative-cote-divoire", {
          ownUrls: [
            [3, "/gestion-locative-cote-divoire"],
            [12, "/logiciel-immobilier-cote-divoire"],
          ],
        }),
        releve(S[3], 3, "https://immotopia.com/gestion-locative-cote-divoire", {
          ownUrls: [
            [3, "/gestion-locative-cote-divoire"],
            [14, "/logiciel-immobilier-cote-divoire"],
          ],
        }),
      ],
    });
    expect(eval1(s)).toBeNull();
  });
});

describe("cannibalisation : les 3 situations réelles (PR-3)", () => {
  it("1. mauvaise page cible constante sur 2 relevés OK (jamais classée sur la cible avant, scénario Immotopia) -> alerte wrong_target_persistent", () => {
    const s = serie({
      keywordId: "kw-immo",
      query: "gestion locative cote d'ivoire",
      targetPage: "/gestion-locative-cote-divoire",
      changements: [],
      releves: [
        releve(S[2], 6, "https://immotopia.com/logiciel-immobilier-cote-divoire"),
        releve(S[3], 7, "https://immotopia.com/logiciel-immobilier-cote-divoire"),
      ],
    });
    const c = eval1(s)!;
    expect(c).not.toBeNull();
    expect(c.kind).toBe("cannibalisation");
    expect(c.severity).toBe("warning");
    expect(c.dedupKey).toBe("seo:cannibalisation:s1:kw-immo:tous:2026-11-30");
    expect(c.detail).toMatchObject({
      targetPage: "/gestion-locative-cote-divoire",
      url: "https://immotopia.com/logiciel-immobilier-cote-divoire",
      previousUrl: "https://immotopia.com/logiciel-immobilier-cote-divoire",
      device: "mobile",
      weekStart: S[3],
      reason: "wrong_target_persistent",
    });
    expect(alertDetailSchema.safeParse(c.detail).success).toBe(true);
    expect(c.title.length).toBeLessThanOrEqual(140);
    expect(c.detail.note!.length).toBeLessThanOrEqual(500);
  });

  it("2. changement de page (RankedPageChange ou previousUrl != url) : détecté même sans RankedPageChange ; un site qui n'est plus classé relève de l'alerte de chute", () => {
    // Sans RankedPageChange mais previousUrl != url dans les relevés.
    const fromReleves = eval1(serie({ changements: [] }))!;
    expect(fromReleves).not.toBeNull();
    expect(fromReleves.detail.reason).toBe("page_changed");
    expect(fromReleves.detail).toMatchObject({ before: 4, after: 18, previousUrl: CIBLE, url: AUTRE, targetPage: CIBLE });

    // Départ de la cible puis disparition : plus aucune page ne prend la place de la cible.
    const lostToNull = serie({
      releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE), releve(S[3], null, null)],
      changements: [sortie(S[2], 4, 16)],
    });
    expect(eval1(lostToNull)).toBeNull();

    // Changement entre deux pages non cibles avec dégradation > places : détecté en page_changed.
    const nonTargetSwitch = eval1(
      serie({
        releves: [releve(S[1], 4, "https://exemple.ci/a"), releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE)],
        changements: [sortie(S[2], 4, 16, { pageAvant: "https://exemple.ci/a" })],
      }),
    )!;
    expect(nonTargetSwitch.detail.reason).toBe("page_changed");
    expect(nonTargetSwitch.detail.previousUrl).toBe("https://exemple.ci/a");
  });

  it("3. double classement intra-SERP via ownUrls ([[3, '/generique'], [12, '/cible']]) sur 2 relevés OK -> alerte intra_serp_co_ranking avec les 2 URLs et rangs", () => {
    const s = serie({
      keywordId: "kw-serp",
      query: "gestion locative",
      targetPage: "/cible",
      changements: [],
      releves: [
        releve(S[2], 3, "https://exemple.ci/generique", {
          ownUrls: [
            [3, "/generique"],
            [12, "/cible"],
          ],
        }),
        releve(S[3], 3, "https://exemple.ci/generique", {
          ownUrls: [
            [3, "/generique"],
            [12, "/cible"],
          ],
        }),
      ],
    });
    const c = eval1(s)!;
    expect(c).not.toBeNull();
    expect(c.kind).toBe("cannibalisation");
    expect(c.severity).toBe("warning");
    expect(c.dedupKey).toBe("seo:cannibalisation:s1:kw-serp:tous:2026-11-30");
    expect(c.detail.reason).toBe("intra_serp_co_ranking");
    expect(c.detail.targetPage).toBe("/cible");
    expect(c.detail.url).toBe("/generique");
    expect(c.detail.items).toEqual([
      { label: "/generique", after: 3 },
      { label: "/cible", after: 12 },
    ]);
    expect(c.detail.note).toContain("/generique");
    expect(c.detail.note).toContain("/cible");
    expect(c.detail.note).toContain("3");
    expect(c.detail.note).toContain("12");
    expect(alertDetailSchema.safeParse(c.detail).success).toBe(true);

    // La même page sous deux adresses (paramètres, slash final) n'est pas un co-classement.
    const meme: ReleveCannibalisation["ownUrls"] = [
      [3, "https://exemple.ci/cible/?utm=1"],
      [12, "/cible"],
    ];
    expect(eval1({ ...s, releves: [releve(S[2], 3, "https://exemple.ci/cible", { ownUrls: meme }), releve(S[3], 3, "https://exemple.ci/cible", { ownUrls: meme })] })).toBeNull();

    // 1 seul relevé intra-SERP (sans mauvaise cible persistante) -> pas d'alerte.
    expect(eval1({ ...s, releves: [s.releves[0]!] })).toBeNull();
  });

  it("cannibalisationHoldOf : maintient sur 1 relevé OK revenu sur cible, résout après 2 relevés OK consécutifs sur la cible", () => {
    const key = cannibalisationKey({ siteId: "s1", keywordId: "k1", changeDate: S[2] });
    const open: OpenAlertRef = { dedupKey: key, kind: "cannibalisation", subject: "casque velo ville", detail: {}, ruleId: null };

    // 1 seul relevé OK revenu sur cible (S[4]) -> gardée par hystérésis.
    const oneBack = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, CIBLE)] });
    expect(cannibalisationHoldOf(open, [oneBack]).holds).toBe(true);

    // 2e relevé OK consécutif revenu sur cible (S[5]) -> résolue !
    const twoBack = serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, CIBLE), releve(S[5], 4, CIBLE)] });
    expect(cannibalisationHoldOf(open, [twoBack]).holds).toBe(false);

    // Retour sur cible mais 2e relevé est SUSPECT -> gardée.
    const suspectBack = serie({
      releves: [releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], 5, CIBLE), releve(S[5], 4, CIBLE, { status: "SUSPECT" })],
    });
    expect(cannibalisationHoldOf(open, [suspectBack]).holds).toBe(true);
  });
});

describe("cannibalisation : alerte (détails, seuils et formats)", () => {
  it("alerte au second relevé, avec libellé prudent et détail conforme au contrat", () => {
    const c = eval1(serie())!;
    expect(c.kind).toBe("cannibalisation");
    expect(c.severity).toBe("warning");
    expect(c.dedupKey).toBe("seo:cannibalisation:s1:k1:tous:2026-11-30");
    expect(c.subject).toBe("casque velo ville");
    expect(c.title).toBe("Cannibalisation possible sur « casque velo ville » (mobile) : la page classée n'est plus /casques, position 4 vers 18");
    expect(c.title.length).toBeLessThanOrEqual(140);
    expect(c.detail).toMatchObject({ before: 4, after: 18, unit: "place", device: "mobile", keyword: "casque velo ville", page: AUTRE, targetPage: CIBLE, url: AUTRE, previousUrl: CIBLE, reason: "page_changed" });
    expect(c.detail.note).toContain("Hypothèse à vérifier");
    expect(c.detail.note).toContain("ce n'est pas une preuve de cause");
    expect(c.detail.note).toContain("/casques");
    expect(c.detail.note).toContain("/blog/choisir-casque");
    expect(c.detail.note).toContain("depuis la semaine du 30 novembre 2026"); // une seule date, en français
    expect(c.detail.note).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(c.detail.note!.length).toBeLessThanOrEqual(500);
    expect(alertDetailSchema.safeParse(c.detail).success).toBe(true);
  });

  it("jamais critique : une hypothèse à vérifier reste « à surveiller », même très loin", () => {
    expect(eval1(serie({ releves: [releve(S[2], 16, AUTRE), releve(S[3], 90, AUTRE)] }))!.severity).toBe("warning");
  });

  it("dernier relevé sans le site : pas d'alerte, et l'alerte ouverte se clôt avec son motif", () => {
    const s = serie({ releves: [releve(S[1], 4, CIBLE), releve(S[2], 16, AUTRE), releve(S[3], 18, AUTRE), releve(S[4], null, null)] });
    expect(eval1(s)).toBeNull();
    const ouverte = { dedupKey: "seo:cannibalisation:s1:k1:tous:2026-11-30", kind: "cannibalisation" as const, subject: "casque velo ville", detail: { before: 4, after: 18 }, ruleId: null };
    expect(cannibalisationHoldOf(ouverte, [s], new Set())).toMatchObject({ holds: false, cause: "not_ranked" });
  });

  it("position de départ plus loin que 30 : Google hésite entre des pages qui ne comptent pas encore (46 vers 67, 81 vers 66)", () => {
    const change = (avant: number, a: number, b: number) => serie({ changements: [sortie(S[2], avant, a)], releves: [releve(S[1], avant, CIBLE), releve(S[2], a, AUTRE), releve(S[3], b, AUTRE)] });
    expect(eval1(change(46, 60, 67))).toBeNull();
    expect(eval1(change(81, 70, 66))).toBeNull();
    expect(eval1(change(31, 50, 52))).toBeNull();
    expect(eval1(change(30, 50, 52))).not.toBeNull();
    // Jamais classé sur la cible : c'est le premier relevé sur la mauvaise page qui compte.
    expect(eval1(serie({ changements: [], releves: [releve(S[2], 46, AUTRE), releve(S[3], 47, AUTRE)] }))).toBeNull();
    expect(eval1(serie({ changements: [], releves: [releve(S[2], 26, AUTRE), releve(S[3], 47, AUTRE)] }))).not.toBeNull();
  });

  it("seuil cannibalisationPlaces gouverne l'escalade page_changed (perte > N) vs wrong_target_persistent", () => {
    const s = serie({ releves: [releve(S[2], 9, AUTRE), releve(S[3], 9, AUTRE)], changements: [sortie(S[2], 4, 9)] });
    expect(eval1(s, { ...CTX, places: 3 })?.detail.reason).toBe("page_changed"); // perte de 5 > 3
    expect(eval1(s, { ...CTX, places: 10 })?.detail.reason).toBe("wrong_target_persistent"); // 5 <= 10 mais mauvaise page persistante sur 2 relevés OK
    const grosse = serie(); // pertes de 12 puis 14
    expect(eval1(grosse, { ...CTX, places: 20 })?.detail.reason).toBe("wrong_target_persistent");
    expect(eval1(grosse, { ...CTX, places: 11 })?.detail.reason).toBe("page_changed");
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

  it("plusieurs séries : une seule alerte par mot-clé, appareils réunis", () => {
    const out = evaluateCannibalisation(
      [serie({ query: "b", keywordId: "kb" }), serie({ query: "a", keywordId: "ka", device: "mobile" }), serie({ query: "a", keywordId: "ka", device: "desktop" }), serie({ query: "c", keywordId: "kc", targetPage: null })],
      CTX,
    );
    expect(out.map((c) => `${c.subject}:${c.detail.device ?? "tous"}`)).toEqual(["a:tous", "b:mobile"]);
    // Le titre garde la place pour le mot-clé : aucun appareil nommé quand les deux sont concernés.
    expect(out[0]!.title).toContain("« a » : la page classée n'est plus /casques");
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

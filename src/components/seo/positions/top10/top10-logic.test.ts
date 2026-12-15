import { describe, expect, it } from "vitest";
import type { ReleveTop10, ResultatTop10 } from "@/lib/seo/serp-historique/types";
import {
  avertissementPlafond,
  classerDomaine,
  comparerSelection,
  datesDisponibles,
  devisConfirmable,
  etatVue,
  lienSur,
  libelleBloc,
  libelleConfirmation,
  libelleReleve,
  lignesTableau,
  messageVide,
  normaliserDomaine,
  formatUsd,
  phraseDevis,
  selectionnerReleves,
} from "./top10-logic";

const res = (position: number, domaine: string, extra: Partial<ResultatTop10> = {}): ResultatTop10 => ({
  position,
  domaine,
  url: `https://${domaine}/page`,
  titre: `Titre ${position}`,
  extrait: null,
  rangAbsolu: position,
  ...extra,
});
const releve = (date: string, o: Partial<ReleveTop10> = {}): ReleveTop10 => ({
  date,
  appareil: "desktop",
  codeLieu: 2384,
  positionSite: null,
  urlSite: null,
  detail: "complet",
  top10: [res(1, "a.ci"), res(2, "b.ci")],
  blocs: [],
  ...o,
});

describe("domaines et classification", () => {
  it("normalise en minuscules sans www ni chemin", () => {
    expect(normaliserDomaine(" WWW.Exemple.CI/page ")).toBe("exemple.ci");
    expect(normaliserDomaine(null)).toBe("");
  });
  it("classe notre domaine, le concurrent suivi, ou neutre", () => {
    expect(classerDomaine("www.Alliance.ci", ["alliance.ci"], ["rival.ci"])).toBe("site");
    expect(classerDomaine("RIVAL.ci", ["alliance.ci"], ["www.rival.ci"])).toBe("concurrent");
    expect(classerDomaine("autre.ci", ["alliance.ci"], ["rival.ci"])).toBe("neutre");
    expect(classerDomaine("", ["alliance.ci"], [])).toBe("neutre");
  });
});

describe("liens et libellés", () => {
  it("ne relie que http(s)", () => {
    expect(lienSur("https://a.ci/x")).toBe("https://a.ci/x");
    expect(lienSur("HTTP://a.ci")).toBe("HTTP://a.ci");
    expect(lienSur("javascript:alert(1)")).toBeNull();
    expect(lienSur("data:text/html,x")).toBeNull();
    expect(lienSur(null)).toBeNull();
  });
  it("libellé de bloc connu ou brut", () => {
    expect(libelleBloc("ai_overview")).toBe("AI Overview");
    expect(libelleBloc("inconnu")).toBe("inconnu");
  });
  it("marque les relevés réduits", () => {
    expect(libelleReleve({ date: "2026-11-18T13:32:00.000Z", detail: "reduit" })).toContain("(réduit)");
    expect(libelleReleve({ date: "2026-11-18T13:32:00.000Z", detail: "complet" })).not.toContain("réduit");
  });
});

describe("tableau", () => {
  it("trie par position et indique les blocs intercalés", () => {
    const r = releve("2026-11-18T10:00:00.000Z", {
      top10: [res(2, "b.ci", { rangAbsolu: 5 }), res(1, "a.ci", { rangAbsolu: 2 })],
      blocs: [
        { type: "ai_overview", rang: 1, domaines: [] },
        { type: "images", rang: 3, domaines: [] },
      ],
    });
    const lignes = lignesTableau(r, ["a.ci"], ["b.ci"]);
    expect(lignes.map((l) => l.resultat.position)).toEqual([1, 2]);
    expect(lignes.map((l) => l.classe)).toEqual(["site", "concurrent"]);
    expect(lignes[0]!.blocsAvant).toEqual(["AI Overview"]);
    expect(lignes[1]!.blocsAvant).toEqual(["Images"]);
  });
  it("sans rang absolu, aucun bloc intercalé", () => {
    const r = releve("2026-11-18T10:00:00.000Z", { top10: [res(1, "a.ci", { rangAbsolu: null })], blocs: [{ type: "images", rang: 1, domaines: [] }] });
    expect(lignesTableau(r, [], [])[0]!.blocsAvant).toEqual([]);
  });
});

describe("sélection des relevés", () => {
  const releves = [
    releve("2026-11-20T10:00:00.000Z", { appareil: "mobile" }),
    releve("2026-11-19T10:00:00.000Z"),
    releve("2026-11-18T10:00:00.000Z", { appareil: "mobile" }),
    releve("2026-11-12T10:00:00.000Z"),
    releve("2026-11-05T10:00:00.000Z", { codeLieu: 1 }),
    releve("2026-11-04T10:00:00.000Z"),
  ];
  it("liste les dates de l'appareil seulement", () => {
    expect(datesDisponibles(releves, "mobile")).toHaveLength(2);
    expect(datesDisponibles(releves, "desktop")).toHaveLength(4);
  });
  it("par défaut : le plus récent contre le précédent de même appareil et même lieu", () => {
    const s = selectionnerReleves(releves, "desktop");
    expect(s.affiche?.date).toBe("2026-11-19T10:00:00.000Z");
    expect(s.apres?.date).toBe("2026-11-19T10:00:00.000Z");
    expect(s.avant?.date).toBe("2026-11-12T10:00:00.000Z");
  });
  it("date choisie : affiche ce relevé ; deux dates choisies, ordre chronologique rétabli", () => {
    const cle = (i: number) => `${releves[i]!.date}|${releves[i]!.appareil}|${releves[i]!.codeLieu}`;
    expect(selectionnerReleves(releves, "desktop", { cleAffichee: cle(3) }).affiche?.date).toBe(releves[3]!.date);
    const s = selectionnerReleves(releves, "desktop", { cleAvant: cle(1), cleApres: cle(3) });
    expect(s.avant?.date).toBe(releves[3]!.date);
    expect(s.apres?.date).toBe(releves[1]!.date);
  });
  it("clé inconnue : retombe sur le défaut ; liste vide : tout est nul", () => {
    expect(selectionnerReleves(releves, "desktop", { cleAffichee: "nope" }).affiche?.date).toBe(releves[1]!.date);
    expect(selectionnerReleves([], "desktop")).toEqual({ affiche: null, avant: null, apres: null });
  });
  it("un seul relevé : pas de comparaison", () => {
    expect(comparerSelection(selectionnerReleves([releve("2026-11-19T10:00:00.000Z")], "desktop"))).toBeNull();
  });
  it("compare et résume", () => {
    const a = releve("2026-11-12T10:00:00.000Z");
    const b = releve("2026-11-19T10:00:00.000Z", { top10: [res(1, "b.ci"), res(2, "c.ci")] });
    const c = comparerSelection(selectionnerReleves([b, a], "desktop"));
    expect(c?.comparaison.entrees.map((e) => e.domaine)).toEqual(["c.ci"]);
    expect(c?.phrase).toContain("entrée");
  });
});

describe("état de la vue", () => {
  it("chargement, erreur, vide, données", () => {
    expect(etatVue({ chargement: true, erreur: null, releves: null })).toBe("chargement");
    expect(etatVue({ chargement: false, erreur: "Oups", releves: null })).toBe("erreur");
    expect(etatVue({ chargement: false, erreur: null, releves: [] })).toBe("vide");
    expect(etatVue({ chargement: false, erreur: null, releves: [releve("2026-11-19T10:00:00.000Z")] })).toBe("donnees");
  });
  it("message vide selon le réglage", () => {
    expect(messageVide("desactive")).toContain("désactivé");
    expect(messageVide("tous")).toContain("Aucun relevé du top 10 pour ce mot-clé");
    expect(messageVide("tous")).toContain("prochain relevé");
  });
});

describe("devis", () => {
  const devis = (o: Record<string, unknown> = {}) =>
    ({
      statut: "devis" as const,
      devis: { taches: 2, coutUnitaireUsd: 0.006, coutTotalUsd: 0.012, tachesDansLeBudget: 2, depasseLePlafond: false, budgetRestantUsd: 41.2, capUsd: 50, appareils: ["desktop", "mobile"], ...o },
    }) as never;
  it("construit la phrase avec tâches, appareils, coût et solde", () => {
    const p = phraseDevis(devis());
    expect(p).toContain("2 tâches (ordinateur et mobile)");
    expect(p).toContain("0,012");
    expect(p).toContain("41,20");
    expect(p).toContain("50");
  });
  it("avertit si le plafond est dépassé et libelle la confirmation", () => {
    expect(avertissementPlafond(devis())).toBeNull();
    expect(avertissementPlafond(devis({ depasseLePlafond: true, tachesDansLeBudget: 1 }))).toContain("1 tâche sur 2");
    expect(libelleConfirmation(devis())).toBe(`Confirmer et lancer (${formatUsd(0.012)})`);
  });
  it("confirmable seulement avec au moins une tâche", () => {
    expect(devisConfirmable(devis())).toBe(true);
    expect(devisConfirmable(devis({ taches: 0 }))).toBe(false);
  });
});

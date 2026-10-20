import { describe, expect, it } from "vitest";
import { buildTrafficBlock, buildVisibilityBlock, groupByFolder, trafficRanges, type KeywordCheck } from "@/lib/seo/dashboard-logic";
import { cardMatches, countCards, filterCards, hideArchived, normalizeSearch } from "@/lib/seo/dashboard-filter";
import type { ProjectCard, ProjectGroup } from "@/lib/seo/dashboard-types";
import { shiftDays } from "@/lib/seo/period";
import { visibility } from "@/lib/serp";

const TO = "2026-10-18";

/** Une ligne par jour à partir de `from`, `count` jours, avec la valeur donnée. */
function days(from: string, count: number, clicks: number) {
  return Array.from({ length: count }, (_, i) => ({ date: shiftDays(from, i), clicks }));
}

describe("trafficRanges", () => {
  it("28 jours finissant à `to`, puis les 28 jours d'avant", () => {
    const r = trafficRanges(TO);
    expect(r.current).toEqual({ from: "2026-09-21", to: TO });
    expect(r.previous).toEqual({ from: "2026-08-24", to: "2026-09-20" });
  });
});

describe("buildTrafficBlock", () => {
  it("sans propriété : NO_PROPERTY, même s'il existe des lignes", () => {
    expect(buildTrafficBlock(false, days("2026-09-21", 28, 5), TO)).toEqual({ state: "NO_PROPERTY" });
  });

  it("aucune donnée : NO_DATA", () => {
    expect(buildTrafficBlock(true, [], TO)).toEqual({ state: "NO_DATA" });
  });

  it("données hors des deux périodes : NO_DATA", () => {
    expect(buildTrafficBlock(true, days("2026-01-01", 10, 3), TO)).toEqual({ state: "NO_DATA" });
  });

  it("somme les 28 jours, compare aux 28 d'avant et donne une courbe de 28 valeurs", () => {
    const rows = [...days("2026-09-21", 28, 10), ...days("2026-08-24", 28, 8)];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({ state: "OK", clicks: 280, previousClicks: 224 });
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.change).toBeCloseTo(0.25, 5);
    expect(b.sparkline).toHaveLength(28);
    expect(b.sparkline.every((v) => v === 10)).toBe(true);
  });

  it("période précédente vide : previousClicks et change à null", () => {
    const b = buildTrafficBlock(true, days("2026-09-21", 28, 4), TO);
    expect(b).toMatchObject({ state: "OK", clicks: 112, previousClicks: null, change: null });
  });

  it("période précédente à zéro clic : change à null (pas de division par zéro)", () => {
    const b = buildTrafficBlock(true, [...days("2026-09-21", 28, 4), ...days("2026-08-24", 28, 0)], TO);
    expect(b).toMatchObject({ state: "OK", previousClicks: 0, change: null });
  });

  it("jours manquants comptés 0 dans la courbe, du plus ancien au plus récent", () => {
    const b = buildTrafficBlock(true, [{ date: TO, clicks: 9 }, { date: "2026-09-21", clicks: 2 }], TO);
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.sparkline[0]).toBe(2);
    expect(b.sparkline[27]).toBe(9);
    expect(b.sparkline[10]).toBe(0);
    expect(b.clicks).toBe(11);
  });

  it("clics actuels absents mais période précédente présente : OK à 0 clic (−100 %)", () => {
    const b = buildTrafficBlock(true, days("2026-08-24", 28, 5), TO);
    expect(b).toMatchObject({ state: "OK", clicks: 0, previousClicks: 140, change: -1 });
  });

  it("ignore les lignes des jours trop récents ou trop anciens", () => {
    const rows = [{ date: "2026-10-19", clicks: 999 }, { date: "2026-08-23", clicks: 999 }, { date: TO, clicks: 1 }];
    expect(buildTrafficBlock(true, rows, TO)).toMatchObject({ state: "OK", clicks: 1, previousClicks: null });
  });
});

const chk = (iso: string, ownPosition: number | null): KeywordCheck => ({ checkedAt: iso, ownPosition });

describe("buildVisibilityBlock", () => {
  it("aucun mot-clé : NO_KEYWORDS", () => {
    expect(buildVisibilityBlock([])).toEqual({ state: "NO_KEYWORDS" });
  });

  it("mots-clés sans relevé : NO_CHECK avec le nombre suivi", () => {
    expect(buildVisibilityBlock([{ checks: [] }, { checks: [] }])).toEqual({ state: "NO_CHECK", tracked: 2 });
  });

  it("un seul relevé : visibilité calculée, pas d'écart, top 3 / top 10", () => {
    const b = buildVisibilityBlock([
      { checks: [chk("2026-10-12T08:00:00Z", 1)] },
      { checks: [chk("2026-10-12T08:00:00Z", 8)] },
      { checks: [chk("2026-10-12T08:00:00Z", null)] },
      { checks: [] },
    ]);
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.tracked).toBe(4);
    expect(b.checked).toBe(3);
    expect(b.visibility).toBe(visibility([1, 8, null], 3));
    expect(b.change).toBeNull();
    expect(b.top3).toBe(1);
    expect(b.top10).toBe(2);
    expect(b.sparkline).toEqual([b.visibility]);
    expect(b.lastCheckAt).toBe("2026-10-12T08:00:00Z");
  });

  it("écart vs relevé précédent sur les mêmes mots-clés (un mot-clé neuf ne fausse pas l'écart)", () => {
    const b = buildVisibilityBlock([
      { checks: [chk("2026-10-19T08:00:00Z", 1), chk("2026-10-12T08:00:00Z", 5)] }, // ordre inversé : trié par la fonction
      { checks: [chk("2026-10-19T08:00:00Z", 3)] }, // neuf : exclu de l'écart
    ]);
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.change).toBe(Math.round((visibility([1], 1) - visibility([5], 1)) * 10) / 10);
    expect(b.visibility).toBe(visibility([1, 3], 2));
  });

  it("absent de la 1re page : visibilité 0, hors top 10", () => {
    const b = buildVisibilityBlock([{ checks: [chk("2026-10-12T08:00:00Z", null)] }]);
    expect(b).toMatchObject({ state: "OK", visibility: 0, top3: 0, top10: 0 });
  });

  it("courbe hebdomadaire : dernier relevé de la semaine, 12 semaines au plus, du plus ancien au plus récent", () => {
    const checks: KeywordCheck[] = [];
    for (let w = 0; w < 15; w++) {
      const monday = new Date(Date.UTC(2026, 6, 6 + 7 * w, 9));
      checks.push(chk(monday.toISOString(), 5));
      // Même semaine, deux jours plus tard : c'est ce relevé qui compte.
      checks.push(chk(new Date(monday.getTime() + 2 * 86_400_000).toISOString(), w === 14 ? 1 : 5));
    }
    const b = buildVisibilityBlock([{ checks }]);
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.sparkline).toHaveLength(12);
    expect(b.sparkline[11]).toBe(visibility([1], 1));
    expect(b.sparkline[0]).toBe(visibility([5], 1));
  });
});

const card = (over: Partial<ProjectCard> & { id: string; name: string }): ProjectCard => ({
  domain: `${over.id}.com`,
  folderId: null,
  archived: false,
  hasGsc: true,
  hasUmami: true,
  health: { state: "SOON" },
  traffic: { state: "NO_DATA" },
  visibility: { state: "NO_KEYWORDS" },
  speed: { state: "SOON" },
  ...over,
});

describe("groupByFolder", () => {
  const folders = [
    { id: "f2", name: "Zèbre", position: 1 },
    { id: "f1", name: "Alpha", position: 0 },
    { id: "f3", name: "Vide", position: 2 },
  ];

  it("dossiers par position, « Sans dossier » en dernier, dossiers vides omis, cartes triées par nom (fr)", () => {
    const groups = groupByFolder(
      [
        card({ id: "a", name: "Zeta", folderId: "f1" }),
        card({ id: "b", name: "Élan", folderId: "f1" }),
        card({ id: "c", name: "Écho", folderId: "f1" }),
        card({ id: "d", name: "Orphelin" }),
        card({ id: "e", name: "Beta", folderId: "f2" }),
      ],
      folders,
    );
    expect(groups.map((g) => g.name)).toEqual(["Alpha", "Zèbre", "Sans dossier"]);
    expect(groups[0].cards.map((c) => c.name)).toEqual(["Écho", "Élan", "Zeta"]);
    expect(groups[2].folderId).toBeNull();
  });

  it("dossier inconnu : la carte va dans « Sans dossier »", () => {
    const groups = groupByFolder([card({ id: "a", name: "A", folderId: "disparu" })], folders);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Sans dossier");
  });

  it("aucune carte : aucun groupe", () => {
    expect(groupByFolder([], folders)).toEqual([]);
  });
});

describe("filtre texte", () => {
  const groups: ProjectGroup[] = [
    {
      folderId: "f1",
      name: "Santé",
      cards: [card({ id: "c1", name: "Clinique Étoile", domain: "clinique-etoile.ci" }), card({ id: "c2", name: "Pharmacie", domain: "pharma.ci", archived: true })],
    },
    { folderId: null, name: "Sans dossier", cards: [card({ id: "c3", name: "Boutique", domain: "boutique.com" })] },
  ];
  const ids = (gs: ProjectGroup[]) => gs.flatMap((g) => g.cards.map((c) => c.id));

  it("normalise casse, accents et espaces", () => {
    expect(normalizeSearch("  ÉTOILE   Clinique ")).toBe("etoile clinique");
  });

  it("insensible à la casse et aux accents, sur le nom", () => {
    expect(ids(filterCards(groups, "ETOILE"))).toEqual(["c1"]);
    expect(ids(filterCards(groups, "étoile"))).toEqual(["c1"]);
  });

  it("porte aussi sur le domaine ; plusieurs mots = tous requis", () => {
    expect(ids(filterCards(groups, "boutique.com"))).toEqual(["c3"]);
    expect(cardMatches(groups[0].cards[0], "clinique ci")).toBe(true);
    expect(cardMatches(groups[0].cards[0], "clinique com")).toBe(false);
  });

  it("recherche vide : groupes inchangés ; aucun résultat : liste vide ; dossiers vidés omis", () => {
    expect(filterCards(groups, "   ")).toBe(groups);
    expect(filterCards(groups, "zzz")).toEqual([]);
    expect(filterCards(groups, "boutique").map((g) => g.name)).toEqual(["Sans dossier"]);
  });

  it("hideArchived retire les archivés et les dossiers qui n'en contiennent que ; countCards compte", () => {
    expect(countCards(groups)).toBe(3);
    expect(countCards(hideArchived(groups))).toBe(2);
    const onlyArchived: ProjectGroup[] = [{ folderId: "x", name: "X", cards: [card({ id: "z", name: "Z", archived: true })] }];
    expect(hideArchived(onlyArchived)).toEqual([]);
  });
});

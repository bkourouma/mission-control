import { describe, expect, it } from "vitest";
import { AUTOPILOT_EVENT_TYPES, AUTOPILOT_EVENT_TYPE_LABELS, AUTOPILOT_RULE_LABELS } from "@/lib/seo/autopilote/types";
import {
  DEFAULT_FILTERS,
  actorLabel,
  countLabel,
  detailText,
  filtersFromSearch,
  filtersToSearch,
  formatCostUsd,
  formatDateTime,
  formatMonthCost,
  hasActiveFilters,
  listQuery,
  periodRange,
  ruleLabel,
  safeExternalUrl,
  supervisorLink,
  typeLabel,
  validDay, groupByDay } from "./logic";
import type { JournalFilters } from "./types";

const flat = (s: string) => s.replace(/[  ]/g, " ");
const NOW = new Date("2026-10-31T14:05:00.000Z");

describe("filtres ↔ adresse", () => {
  it("adresse vide = filtres par défaut, et l'inverse", () => {
    expect(filtersFromSearch("")).toEqual(DEFAULT_FILTERS);
    expect(filtersToSearch(DEFAULT_FILTERS)).toBe("");
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
  });

  it("aller-retour complet (période personnalisée)", () => {
    const f: JournalFilters = { site: "abc123", type: "MERGED", gravite: "WARNING", periode: "perso", du: "2026-10-01", au: "2026-10-15" };
    const search = filtersToSearch(f);
    expect(search).toBe("site=abc123&type=MERGED&gravite=WARNING&du=2026-10-01&au=2026-10-15");
    expect(filtersFromSearch(search)).toEqual(f);
    expect(hasActiveFilters(f)).toBe(true);
  });

  it("aller-retour des périodes prédéfinies", () => {
    for (const periode of ["7j", "30j"] as const) {
      const f: JournalFilters = { ...DEFAULT_FILTERS, periode };
      expect(filtersToSearch(f)).toBe(`periode=${periode}`);
      expect(filtersFromSearch(`periode=${periode}`)).toEqual(f);
    }
  });

  it("ignore les valeurs inconnues ou invalides", () => {
    const f = filtersFromSearch("type=NOPE&gravite=GRAVE&du=2026-02-31&au=hier&periode=1an");
    expect(f).toEqual(DEFAULT_FILTERS);
  });

  it("une période prédéfinie l'emporte sur du/au ; du seul suffit pour « perso »", () => {
    expect(filtersFromSearch("periode=7j&du=2026-10-01")).toEqual({ ...DEFAULT_FILTERS, periode: "7j" });
    expect(filtersFromSearch("du=2026-10-01")).toEqual({ ...DEFAULT_FILTERS, periode: "perso", du: "2026-10-01" });
  });

  it("retient la première valeur valide d'une liste", () => {
    expect(filtersFromSearch("type=NOPE,MERGED,DEPLOY_OK&gravite=CRITICAL,INFO")).toMatchObject({ type: "MERGED", gravite: "CRITICAL" });
  });

  it("n'écrit pas de dates hors période personnalisée", () => {
    expect(filtersToSearch({ ...DEFAULT_FILTERS, periode: "tout", du: "2026-10-01" })).toBe("");
  });

  it("validDay refuse les jours inexistants", () => {
    expect(validDay("2026-10-31")).toBe("2026-10-31");
    expect(validDay("2026-02-30")).toBe("");
    expect(validDay("31/10/2026")).toBe("");
    expect(validDay(null)).toBe("");
  });
});

describe("requête d'API", () => {
  it("n'envoie que les filtres renseignés, avec la limite", () => {
    expect(listQuery(DEFAULT_FILTERS, { now: NOW })).toBe("limit=50");
    expect(listQuery({ ...DEFAULT_FILTERS, site: "s1", gravite: "CRITICAL", type: "MERGED" }, { now: NOW, before: "2026-10-30T00:00:00.000Z~x", limit: 20 })).toBe(
      "site=s1&type=MERGED&gravite=CRITICAL&before=2026-10-30T00%3A00%3A00.000Z%7Ex&limit=20",
    );
  });

  it("calcule les bornes des périodes (jour courant compris)", () => {
    expect(periodRange({ ...DEFAULT_FILTERS, periode: "7j" }, NOW)).toEqual({ du: "2026-10-25", au: "" });
    expect(periodRange({ ...DEFAULT_FILTERS, periode: "30j" }, NOW)).toEqual({ du: "2026-10-02", au: "" });
    expect(periodRange(DEFAULT_FILTERS, NOW)).toEqual({ du: "", au: "" });
    expect(listQuery({ ...DEFAULT_FILTERS, periode: "7j" }, { now: NOW })).toBe("du=2026-10-25&limit=50");
  });

  it("remet des dates inversées dans l'ordre", () => {
    expect(periodRange({ ...DEFAULT_FILTERS, periode: "perso", du: "2026-10-20", au: "2026-10-10" }, NOW)).toEqual({ du: "2026-10-10", au: "2026-10-20" });
  });
});

describe("libellés", () => {
  it("chaque type et chaque règle a un libellé français", () => {
    for (const t of AUTOPILOT_EVENT_TYPES) expect(typeLabel(t)).toBe(AUTOPILOT_EVENT_TYPE_LABELS[t]);
    expect(typeLabel("INCONNU")).toBe("INCONNU");
    expect(ruleLabel(null)).toBeNull();
    const rule = Object.keys(AUTOPILOT_RULE_LABELS)[0] as keyof typeof AUTOPILOT_RULE_LABELS;
    expect(ruleLabel(rule)).toBe(AUTOPILOT_RULE_LABELS[rule]);
  });

  it("acteurs", () => {
    expect(actorLabel("AUTOPILOT")).toBe("Autopilote");
    expect(actorLabel("USER")).toBe("Vous");
    expect(actorLabel("SYSTEM")).toBe("Système");
  });

  it("lien du superviseur et pluriel", () => {
    expect(supervisorLink("s 1")).toBe("/seo/superviseur?site=s%201&etape=tout");
    expect(flat(countLabel(1))).toBe("1 action");
    expect(flat(countLabel(0))).toBe("0 action");
    expect(flat(countLabel(1234))).toBe("1 234 actions");
  });
});

describe("formats", () => {
  it("date et heure en UTC", () => {
    expect(flat(formatDateTime("2026-10-31T14:05:00.000Z"))).toBe("31 oct. 2026 à 14:05");
    expect(formatDateTime("pas une date")).toBe("—");
  });

  it("coût en dollars", () => {
    expect(formatCostUsd(null)).toBe("—");
    expect(formatCostUsd(0)).toBe("—");
    expect(flat(formatCostUsd(0.4231))).toBe("0,42 $");
    expect(flat(formatCostUsd(0.001))).toBe("< 0,01 $");
    expect(flat(formatCostUsd(1234.5))).toBe("1 234,50 $");
    expect(flat(formatMonthCost(0))).toBe("0,00 $");
    expect(flat(formatMonthCost(12.3))).toBe("12,30 $");
  });

  it("adresse externe : http et https seulement", () => {
    expect(safeExternalUrl("https://github.com/o/r/pull/3")).toBe("https://github.com/o/r/pull/3");
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,x")).toBeNull();
    expect(safeExternalUrl("n'importe quoi")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });

  it("détail : JSON remis en forme, sinon texte, vide = rien", () => {
    expect(detailText(null)).toBeNull();
    expect(detailText("  ")).toBeNull();
    expect(detailText('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(detailText("texte <b>brut</b>")).toBe("texte <b>brut</b>");
    expect(detailText("{cassé")).toBe("{cassé");
  });
});

describe("groupByDay", () => {
  it("regroupe par jour UTC sans changer l'ordre, avec un titre en français", () => {
    const g = groupByDay([{ createdAt: "2026-10-31T23:59:00.000Z" }, { createdAt: "2026-10-31T00:00:00.000Z" }, { createdAt: "2026-10-30T12:00:00.000Z" }]);
    expect(g.map((x) => x.items.length)).toEqual([2, 1]);
    expect(g[0].title).toBe("Samedi 31 octobre 2026");
  });
});

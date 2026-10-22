import { describe, expect, it } from "vitest";
import { IDEA_TYPES, type SeoIdeaDto } from "@/lib/seo/actions/types";
import {
  DEFAULT_IDEAS_FILTER,
  IDEA_TYPE_STYLES,
  buildTaskOptions,
  countByType,
  filterIdeas,
  humanizeKey,
  ideaPriorityText,
  rationaleRows,
  relativeRefreshLabel,
  sortIdeas,
  suggestedTaskPriority,
  toApiFilter,
} from "./ideas-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function idea(over: Partial<SeoIdeaDto>): SeoIdeaDto {
  return {
    id: "i", siteId: "s", type: "content", source: "gsc", page: null, keyword: null, title: "T", rationale: {},
    priority: "medium", status: "NEW", createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", lastSeenAt: "2026-10-10T10:00:00.000Z",
    ...over,
  };
}

describe("rationaleRows", () => {
  it("formate les clés connues en français", () => {
    const rows = rationaleRows({ position: 8.4, impressions: 1250, ctr: 0.011, expectedCtr: 0.035, pages: 12, score: 38, missingTopics: 5, engagementRate: 0.31 });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, [r.label, norm(r.value)]]));
    expect(byKey.position).toEqual(["Position moyenne", "8,4"]);
    expect(byKey.impressions).toEqual(["Impressions", "1 250"]);
    expect(byKey.ctr[1]).toBe("1,1 %");
    expect(byKey.expectedCtr[1]).toBe("3,5 %");
    expect(byKey.pages).toEqual(["Pages concernées", "12"]);
    expect(byKey.score).toEqual(["Score de contenu", "38"]);
    expect(byKey.missingTopics[1]).toBe("5");
    expect(byKey.engagementRate[1]).toBe("31,0 %");
  });
  it("traduit la gravité, les booléens et les valeurs nulles", () => {
    const rows = rationaleRows({ severity: "critical", mobile: true, other: null });
    expect(rows.map((r) => r.value)).toEqual(["Critique", "Oui", "—"]);
  });
  it("repli lisible pour une clé inconnue", () => {
    expect(humanizeKey("bounceCount")).toBe("Bounce count");
    expect(humanizeKey("lcp_ms")).toBe("Lcp ms");
    expect(rationaleRows({ zzzTotal: 1500.5 })[0].label).toBe("Zzz total");
    expect(rationaleRows(null)).toEqual([]);
  });
  it("un taux déjà en pourcentage reste cohérent", () => {
    expect(norm(rationaleRows({ ctr: 3.5 })[0].value)).toBe("3,5 %");
  });
});

describe("styles des types", () => {
  it("7 entrées toutes différentes", () => {
    const values = IDEA_TYPES.map((t) => IDEA_TYPE_STYLES[t]);
    expect(values).toHaveLength(7);
    expect(new Set(values).size).toBe(7);
    for (const v of values) expect(v).toMatch(/bg-\w+-500\/15 text-\w+-300 border-\w+-500\/30/);
  });
});

describe("filtres, compteurs et tri", () => {
  const list = [
    idea({ id: "a", type: "content", priority: "low", createdAt: "2026-10-12T00:00:00.000Z" }),
    idea({ id: "b", type: "links", priority: "high", createdAt: "2026-10-01T00:00:00.000Z" }),
    idea({ id: "c", type: "links", priority: "high", createdAt: "2026-10-05T00:00:00.000Z", status: "DISMISSED" }),
    idea({ id: "d", type: "ux", priority: "medium" }),
  ];
  it("tri : priorité haute d'abord puis les plus récentes", () => {
    expect(sortIdeas(list).map((i) => i.id)).toEqual(["c", "b", "d", "a"]);
  });
  it("filtres locaux", () => {
    expect(filterIdeas(list, DEFAULT_IDEAS_FILTER).map((i) => i.id).sort()).toEqual(["a", "b", "d"]);
    expect(filterIdeas(list, { type: "links", priority: "all", status: "ALL" })).toHaveLength(2);
    expect(filterIdeas(list, { type: "all", priority: "high", status: "DISMISSED" }).map((i) => i.id)).toEqual(["c"]);
  });
  it("filtre envoyé à l'accès : sans le type", () => {
    expect(toApiFilter(DEFAULT_IDEAS_FILTER)).toEqual({ status: "NEW" });
    expect(toApiFilter({ type: "ux", priority: "high", status: "ALL" })).toEqual({ priority: "high" });
  });
  it("compteurs par type", () => {
    const c = countByType(list);
    expect(c.links).toBe(2);
    expect(c.content).toBe(1);
    expect(c.strategy).toBe(0);
    expect(Object.keys(c)).toHaveLength(7);
  });
  it("texte de priorité", () => {
    expect(ideaPriorityText("high")).toBe("Priorité haute");
  });
});

describe("relativeRefreshLabel", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  it.each([
    [null, "jamais"],
    ["illisible", "jamais"],
    ["2026-10-20T11:59:40.000Z", "à l'instant"],
    ["2026-10-20T11:55:00.000Z", "il y a 5 minutes"],
    ["2026-10-20T11:00:00.000Z", "il y a 1 heure"],
    ["2026-10-20T09:00:00.000Z", "il y a 3 heures"],
    ["2026-10-18T12:00:00.000Z", "il y a 2 jours"],
  ])("%s", (iso, expected) => {
    expect(relativeRefreshLabel(iso, now)).toBe(expected);
  });
});

describe("formulaire de tâche", () => {
  it("priorité proposée d'après l'idée", () => {
    expect(suggestedTaskPriority(idea({ priority: "high" }))).toBe("HIGH");
    expect(suggestedTaskPriority(idea({ priority: "low" }))).toBe("LOW");
  });
  it("omet les champs vides et valide la date", () => {
    expect(buildTaskOptions({ assignee: " ", dueDate: "", priority: "NORMAL" })).toEqual({ ok: true, options: { priority: "NORMAL" } });
    expect(buildTaskOptions({ assignee: "Awa", dueDate: "2026-11-02", priority: "HIGH" })).toEqual({
      ok: true,
      options: { assignee: "Awa", dueDate: "2026-11-02", priority: "HIGH" },
    });
    expect(buildTaskOptions({ assignee: "", dueDate: "2026-13-45", priority: "HIGH" }).ok).toBe(false);
  });
});

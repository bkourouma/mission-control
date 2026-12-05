import { describe, expect, it } from "vitest";
import { indexationIdeaCandidates, makeIndexationGenerator } from "./generators-indexation";
import { EXCLUSION_CHECKS } from "@/lib/seo/indexation/labels";
import { summarizeIndexation, type SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { ideaIndexationRank, INDEXATION_HOME_TITLE } from "./types";

const NOW = new Date("2026-12-05T10:00:00.000Z");

function inspection(url: string, over: Record<string, unknown> = {}, finishedAt = "2026-12-03T09:00:00.000Z") {
  return {
    finishedAt: new Date(finishedAt),
    result: JSON.stringify({
      version: "GOOGLE_INDEXED_SNAPSHOT",
      url,
      verdict: "NEUTRAL",
      coverageState: "Explorée, actuellement non indexée",
      lastCrawlTime: "2026-12-01T08:00:00.000Z",
      ...over,
    }),
  };
}

const status = (inspections: ReturnType<typeof inspection>[], importantUrls: string[] = []): SiteIndexationStatus =>
  summarizeIndexation({ siteId: "s1", domain: "exemple.com", inspections, importantUrls, now: NOW });

describe("indexationIdeaCandidates", () => {
  it("accueil exclu : une idée prioritaire avec la raison, le dernier passage et les trois vérifications", () => {
    const [c, ...rest] = indexationIdeaCandidates(status([inspection("https://exemple.com/")]));
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ rule: "indexation-excluded", type: "technical", priority: "high", title: INDEXATION_HOME_TITLE, subject: "/" });
    expect(c.rationale.raison_google).toBe("Explorée, actuellement non indexée");
    expect(String(c.rationale.dernier_passage_robot)).toMatch(/2026/);
    expect(c.rationale.verification_1).toBe(EXCLUSION_CHECKS[0]);
    expect(c.rationale.verification_2).toBe(EXCLUSION_CHECKS[1]);
    expect(c.rationale.verification_3).toBe(EXCLUSION_CHECKS[2]);
  });
  it("autre page importante exclue : « Faire indexer la page … », l'accueil d'abord", () => {
    const list = indexationIdeaCandidates(status([inspection("https://exemple.com/tarifs"), inspection("https://exemple.com/")], ["/tarifs"]));
    expect(list.map((c) => c.title)).toEqual([INDEXATION_HOME_TITLE, "Faire indexer la page /tarifs"]);
    expect(list.map((c) => ideaIndexationRank(c))).toEqual([0, 1]);
  });
  it("accueil indexé : aucune idée", () => {
    expect(indexationIdeaCandidates(status([inspection("https://exemple.com/", { verdict: "PASS" })]))).toEqual([]);
  });
  it("accueil jamais inspecté : aucune idée", () => {
    expect(indexationIdeaCandidates(status([]))).toEqual([]);
  });
  it("constat périmé : aucune idée (l'accueil reste signalé ailleurs, en avertissement)", () => {
    expect(indexationIdeaCandidates(status([inspection("https://exemple.com/", {}, "2026-10-01T09:00:00.000Z")]))).toEqual([]);
  });
  it("une autre page exclue sans que l'accueil le soit : une idée pour cette page seulement", () => {
    const list = indexationIdeaCandidates(status([inspection("https://exemple.com/", { verdict: "PASS" }), inspection("https://exemple.com/offre")], ["/offre"]));
    expect(list.map((c) => c.title)).toEqual(["Faire indexer la page /offre"]);
  });
});

describe("makeIndexationGenerator", () => {
  it("utilise la lecture fournie", async () => {
    const gen = makeIndexationGenerator(async () => status([inspection("https://exemple.com/")]));
    expect(await gen("s1", NOW)).toHaveLength(1);
  });
  it("lecture en échec : l'exception remonte (l'actualisation ne retire alors aucune idée)", async () => {
    const gen = makeIndexationGenerator(async () => {
      throw new Error("base indisponible");
    });
    await expect(gen("s1", NOW)).rejects.toThrow();
  });
});

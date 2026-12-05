import { describe, expect, it } from "vitest";
import { INDEXATION_STALE_DAYS, summarizeIndexation } from "@/lib/seo/indexation/status";
import { buildIndexationCandidates, indexationSubject } from "./indexation-eval";
import { ALERT_KIND_LABELS, ALERT_KIND_SWITCH, pageNotIndexedKey } from "./types";

const NOW = new Date("2026-12-05T14:00:00.000Z");
const STORED = {
  url: "https://www.exemple.ci/",
  version: "GOOGLE_INDEXED_SNAPSHOT",
  verdict: "NEUTRAL",
  coverageState: "Explorée, actuellement non indexée",
  lastCrawlTime: "2026-10-16T10:39:15Z",
};
const status = (rows: { data: unknown; at?: string }[], importantUrls: string[] = []) =>
  summarizeIndexation({
    siteId: "s1",
    domain: "exemple.ci",
    now: NOW,
    importantUrls,
    inspections: rows.map((r) => ({ result: JSON.stringify(r.data), finishedAt: r.at ?? "2026-12-05T12:32:40.000Z" })),
  });
const HOME_KEY = pageNotIndexedKey({ siteId: "s1", url: "https://exemple.ci/" });

describe("contrat de l'alerte « Page importante non indexée »", () => {
  it("libellé et interrupteur partagé avec les pages en erreur", () => {
    expect(ALERT_KIND_LABELS.page_not_indexed).toBe("Page importante non indexée");
    expect(ALERT_KIND_SWITCH.page_not_indexed).toBe("pageError");
  });
  it("clé stable, sans date, identique avec ou sans « www. »", () => {
    expect(HOME_KEY).toBe("seo:page_not_indexed:s1:https%3A%2F%2Fexemple.ci%2F");
    expect(indexationSubject("www.Exemple.ci", "/")).toBe("https://exemple.ci/");
  });
});

describe("buildIndexationCandidates", () => {
  it("accueil exclu (inspection récente) : une alerte critique avec la raison de Google", () => {
    const r = buildIndexationCandidates({ siteId: "s1", status: status([{ data: STORED }]), openAlerts: [] });
    expect(r.keepKeys).toEqual([]);
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({
      dedupKey: HOME_KEY,
      kind: "page_not_indexed",
      subject: "https://exemple.ci/",
      severity: "critical",
      title: "Page d'accueil exclue de l'index Google : Explorée, actuellement non indexée",
      detail: { page: "https://exemple.ci/" },
    });
    expect(r.candidates[0].detail.note).toContain("Dernier passage du robot de Google : 16 oct. 2026.");
  });

  it("page cible exclue : alerte critique distincte", () => {
    const r = buildIndexationCandidates({
      siteId: "s1",
      status: status([{ data: { ...STORED, verdict: "PASS" } }, { data: { ...STORED, url: "https://exemple.ci/tarifs" } }], ["/tarifs"]),
      openAlerts: [],
    });
    expect(r.candidates.map((c) => c.subject)).toEqual(["https://exemple.ci/tarifs"]);
    expect(r.candidates[0].title).toBe("Page exclue de l'index Google : /tarifs (Explorée, actuellement non indexée)");
  });

  it("indexée ou jamais inspectée : rien", () => {
    expect(buildIndexationCandidates({ siteId: "s1", status: status([{ data: { ...STORED, verdict: "PASS" } }]), openAlerts: [] })).toEqual({ candidates: [], keepKeys: [] });
    expect(buildIndexationCandidates({ siteId: "s1", status: status([]), openAlerts: [] })).toEqual({ candidates: [], keepKeys: [] });
  });

  it("exclusion périmée : l'alerte ouverte est gardée, aucune nouvelle n'est créée", () => {
    const old = new Date(NOW.getTime() - (INDEXATION_STALE_DAYS + 1) * 86_400_000).toISOString();
    const open = [{ dedupKey: HOME_KEY, kind: "page_not_indexed" as const, subject: "https://exemple.ci/", detail: {}, ruleId: null }];
    expect(buildIndexationCandidates({ siteId: "s1", status: status([{ data: STORED, at: old }]), openAlerts: open })).toEqual({ candidates: [], keepKeys: [HOME_KEY] });
    expect(buildIndexationCandidates({ siteId: "s1", status: status([{ data: STORED, at: old }]), openAlerts: [] })).toEqual({ candidates: [], keepKeys: [] });
  });
});

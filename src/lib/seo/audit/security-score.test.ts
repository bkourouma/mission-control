import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { buildEffectiveChecks, evaluateSiteChecks } from "./checks-logic-registry";
import { makeFacts, makeSiteEnv } from "./checks-logic-testkit";
import type { SecurityAggregate } from "./checks-logic-types";
import { computeOptimizationScore } from "./optimization-score";
import { totalsFromDrafts } from "./score";

const SECURITY_IDS = [
  "security-hsts-missing",
  "security-csp-missing",
  "security-x-content-type-options-missing",
  "security-frame-protection-missing",
  "security-referrer-policy-missing",
];
const PAGES = 100;
const missingEverywhere: SecurityAggregate = Object.fromEntries(
  ["hsts", "csp", "xContentTypeOptions", "xFrameOptions", "referrerPolicy"].map((k) => [k, { pages: PAGES, measuredPages: PAGES, sampleUrls: ["https://exemple.com/"] }]),
) as SecurityAggregate;

describe("score d'optimisation et en-têtes de sécurité", () => {
  it("les 5 contrôles sont des contrôles de site de niveau Remarque", () => {
    for (const id of SECURITY_IDS) {
      const c = AUDIT_CHECKS.find((x) => x.id === id)!;
      expect([c.scope, c.defaultSeverity], id).toEqual(["site", "NOTICE"]);
    }
  });

  it("site de 100 pages sans autre problème : 5 remarques de site, le score ne bouge presque pas (>= 99,5)", () => {
    const drafts = evaluateSiteChecks(makeFacts(), makeSiteEnv({ security: missingEverywhere }), buildEffectiveChecks([]));
    const security = drafts.filter((d) => SECURITY_IDS.includes(d.checkId));
    expect(security).toHaveLength(5);
    expect(security.every((d) => d.pageId === null && d.severity === "NOTICE")).toBe(true);
    const totals = totalsFromDrafts(security, PAGES);
    expect([totals.errorCount, totals.warningCount, totals.noticeCount]).toEqual([0, 0, 5]);
    expect(totals.optimizationScore).toBeGreaterThanOrEqual(99.5);
    expect(totals.optimizationScore).toBe(99.8);
  });

  it("ancien comportement par page (HSTS en Avertissement + 4 remarques sur chaque page) : 500 occurrences, score écrasé", () => {
    const old = computeOptimizationScore({ errorCount: 0, warningCount: PAGES, noticeCount: 4 * PAGES, pagesCounted: PAGES });
    const now = computeOptimizationScore({ errorCount: 0, warningCount: 0, noticeCount: 5, pagesCounted: PAGES });
    expect(old).toBe(60.7);
    expect(now).toBe(99.8);
    expect(now! - old!).toBeGreaterThan(39);
  });

  it("aucune donnée de sécurité (audit antérieur) : aucun problème de sécurité", () => {
    const drafts = evaluateSiteChecks(makeFacts(), makeSiteEnv(), buildEffectiveChecks([]));
    expect(drafts.some((d) => SECURITY_IDS.includes(d.checkId))).toBe(false);
  });
});

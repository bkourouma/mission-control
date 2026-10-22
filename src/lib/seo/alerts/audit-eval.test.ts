import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/seo/audit/compare", () => ({ compareAudits: vi.fn(), listComparedIssuePages: vi.fn() }));

import { auditAlertSeverity, blockingIssueTitle, checkLabel, newBlockingChecks, stillFailingKeys } from "./audit-eval";
import type { OpenAlertRef } from "./eval-types";

const check = (checkId: string, severity: "ERROR" | "WARNING" | "NOTICE", newCount: number, unchangedCount = 0, fixedCount = 0) => ({ checkId, severity, newCount, unchangedCount, fixedCount });
const open = (dedupKey: string, subject: string, kind: OpenAlertRef["kind"] = "new_blocking_issue"): OpenAlertRef => ({ dedupKey, kind, subject, detail: {}, ruleId: null });

describe("checkLabel", () => {
  it("libellé du catalogue, sinon l'identifiant", () => {
    expect(checkLabel("page-http-4xx")).toBe("Pages en erreur 4xx");
    expect(checkLabel("controle-inconnu")).toBe("controle-inconnu");
  });
});

describe("auditAlertSeverity", () => {
  it("critique si le score baisse, sinon avertissement", () => {
    expect(auditAlertSeverity(-0.1)).toBe("critical");
    expect(auditAlertSeverity(0)).toBe("warning");
    expect(auditAlertSeverity(4)).toBe("warning");
    expect(auditAlertSeverity(null)).toBe("warning");
  });
});

describe("newBlockingChecks", () => {
  it("garde les contrôles en erreur ayant de nouvelles pages", () => {
    const list = newBlockingChecks([check("a", "ERROR", 2), check("b", "ERROR", 0, 5), check("c", "WARNING", 9), check("d", "NOTICE", 1)]);
    expect(list.map((c) => c.checkId)).toEqual(["a"]);
  });
});

describe("blockingIssueTitle", () => {
  it("singulier et pluriel", () => {
    expect(blockingIssueTitle("page-http-4xx", 1)).toBe("Nouveau problème bloquant : Pages en erreur 4xx (1 page touchée)");
    expect(blockingIssueTitle("page-http-4xx", 3)).toBe("Nouveau problème bloquant : Pages en erreur 4xx (3 pages touchées)");
  });
});

describe("stillFailingKeys", () => {
  const checks = [check("a", "ERROR", 0, 3), check("b", "ERROR", 0, 0, 4), check("c", "ERROR", 1), check("w", "WARNING", 0, 2)];
  it("garde les alertes dont le contrôle est encore en erreur, pas les contrôles corrigés", () => {
    const keys = stillFailingKeys(checks, [open("k-a", "a"), open("k-b", "b"), open("k-c", "c"), open("k-w", "w"), open("k-x", "absent")], new Set());
    expect(keys).toEqual(["k-a", "k-c"]);
  });
  it("ne garde pas une clé déjà candidate ni une alerte d'un autre type", () => {
    const keys = stillFailingKeys(checks, [open("k-a", "a"), open("k-a2", "a", "traffic_drop")], new Set(["k-a"]));
    expect(keys).toEqual([]);
  });
});

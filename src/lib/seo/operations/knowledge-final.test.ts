import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  autopilotRecState: { findUnique: vi.fn() },
  claudeRun: { findUnique: vi.fn() },
  seoBusinessFact: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
import {
  getVerifierBusinessSources,
  verificationKnowledgeProblem,
} from "./connaissances";
const now = new Date("2026-11-20T10:00:00Z");
const forbidden = {
  id: "forbidden",
  kind: "FORBIDDEN",
  statement: "Paiement en ligne des loyers",
  source: "base/produit.md",
  reviewAt: new Date("2027-01-01"),
  validatedAt: now,
};

beforeEach(() => {
  vi.resetAllMocks();
  db.autopilotRecState.findUnique.mockResolvedValue({ verifyRunId: "review" });
  db.claudeRun.findUnique.mockResolvedValue({
    body: JSON.stringify({ knowledgeSources: [] }),
    report: JSON.stringify({
      verdict: "OK",
      summary: "Changement technique",
      reasons: [],
      claims: [],
    }),
  });
  db.seoBusinessFact.findMany.mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe("interdictions métier au dernier contrôle de fusion", () => {
  it("impose une nouvelle revue si une interdiction apparaît après un verdict sans sources métier positives", async () => {
    await expect(
      verificationKnowledgeProblem("r", "s", now),
    ).resolves.toBeNull();
    db.seoBusinessFact.findMany.mockResolvedValue([forbidden]);
    await expect(
      verificationKnowledgeProblem("r", "s", now),
    ).resolves.toContain("interdiction métier");
  });
  it("accepte une interdiction déjà présentée au vérificateur, puis invalide sa modification", async () => {
    db.seoBusinessFact.findMany.mockResolvedValue([forbidden]);
    const [reference] = await getVerifierBusinessSources("s", now);
    db.claudeRun.findUnique.mockResolvedValue({
      body: JSON.stringify({
        knowledgeSources: [],
        knowledgeForbiddenSources: [reference.reference],
      }),
      report: JSON.stringify({
        verdict: "OK",
        summary: "Conforme aux interdictions",
        reasons: [],
        claims: [],
      }),
    });
    await expect(
      verificationKnowledgeProblem("r", "s", now),
    ).resolves.toBeNull();
    db.seoBusinessFact.findMany.mockResolvedValue([
      { ...forbidden, statement: "Garantie de délivrabilité" },
    ]);
    await expect(
      verificationKnowledgeProblem("r", "s", now),
    ).resolves.toContain("interdiction métier");
  });
});

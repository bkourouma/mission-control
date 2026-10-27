import { describe, expect, it } from "vitest";
import { AUTOPILOT_GUARDRAILS } from "@/lib/seo-autopilot";
import type { Recommendation } from "../types";
import { buildIssue } from "./issue";

const rec = (over: Partial<Recommendation> = {}): Recommendation => ({
  id: "rec1",
  siteId: "s1",
  source: "AUDIT",
  sourceRef: null,
  fingerprint: "fp",
  title: "Ajouter une balise title",
  detail: "Écrire un title de 60 caractères.",
  rationale: "La page n'a aucun title.",
  pageUrl: "https://exemple.com/tarifs",
  priority: "HIGH",
  effort: "SMALL",
  kind: "CODE",
  status: "IN_PROGRESS",
  claudeRunId: null,
  prUrl: null,
  prNumber: null,
  prState: null,
  ciState: null,
  integrationState: null,
  previewUrl: null,
  integrationBranch: null,
  dismissReason: null,
  lastError: null,
  seenCount: 1,
  firstSeenAt: new Date(),
  lastSeenAt: new Date(),
  decidedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe("buildIssue", () => {
  it("compose le titre, le corps et les garde-fous", () => {
    const { title, body } = buildIssue(rec(), { domain: "exemple.com" });
    expect(title).toBe("SEO : Ajouter une balise title");
    expect(body).toContain("exemple.com");
    expect(body).toContain("Page concernée : https://exemple.com/tarifs");
    expect(body).toContain("Écrire un title de 60 caractères.");
    expect(body).toContain("La page n'a aucun title.");
    expect(body).toContain("lint");
    expect(body).toContain("Recommandation n° rec1 du superviseur SEO");
    expect(body.endsWith(AUTOPILOT_GUARDRAILS)).toBe(true);
  });

  it("omet la page absente", () => {
    expect(buildIssue(rec({ pageUrl: null }), { domain: "exemple.com" }).body).not.toContain("Page concernée");
  });

  it("borne le titre à 200 caractères", () => {
    expect(buildIssue(rec({ title: "x".repeat(500) }), { domain: "e.com" }).title.length).toBeLessThanOrEqual(200);
  });

  it("tronque le reste, jamais les garde-fous", () => {
    const { body } = buildIssue(rec({ detail: "d".repeat(9000), rationale: "r".repeat(9000) }), { domain: "e.com" });
    expect(body.length).toBeLessThanOrEqual(10_000);
    expect(body.endsWith(AUTOPILOT_GUARDRAILS)).toBe(true);
  });
});

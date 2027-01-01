import { describe, expect, it } from "vitest";
import { AUTOPILOT_GUARDRAILS } from "@/lib/seo-autopilot";
import type { Recommendation } from "../types";
import { buildWriterGuidelines } from "../../autopilote/consignes";
import { DEFAULT_PROTECTED_PATHS } from "../../autopilote/types";
import { NO_CHANGE_MARKER } from "./echecs";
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
  integrationSha: null,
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
    expect(body).toContain(AUTOPILOT_GUARDRAILS);
    expect(body.endsWith(buildWriterGuidelines())).toBe(true);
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
    expect(body).toContain(AUTOPILOT_GUARDRAILS);
    expect(body.endsWith(buildWriterGuidelines())).toBe(true);
  });

  it("inclut les consignes éditoriales et les chemins interdits", () => {
    const { body } = buildIssue(rec(), { domain: "exemple.com" });
    expect(body).toContain("n'affirmez que ce qui figure dans les sources du site");
    expect(body).toContain("branche par défaut");
    expect(body).toContain("À confirmer");
    expect(body).toContain("Affirmations nouvelles et sources");
    expect(body).toContain("docs/seo/regles-editoriales.md");
    expect(body).toContain("ne touchez jamais");
    for (const p of [".github/**", "**/api/**", "**/mentions-legales*", "prisma/**", ".env", "**/pricing*"]) expect(body).toContain(p);
    expect(DEFAULT_PROTECTED_PATHS.length).toBeGreaterThan(50);
  });

  it("reprend les règles et chemins protégés propres au site, et reste borné", () => {
    const { body } = buildIssue(rec({ detail: "d".repeat(9000) }), { domain: "e.com" }, { rulesPaths: ["docs/regles-site.md"], protectedPaths: ["**/offres/**", "contenu/prix.json"] });
    expect(body).toContain("docs/regles-site.md");
    expect(body).toContain("**/offres/**");
    expect(body).toContain("contenu/prix.json");
    expect(body.length).toBeLessThanOrEqual(10_000);
    expect(body).toContain(AUTOPILOT_GUARDRAILS);
  });

  it("des listes de site énormes ne font jamais disparaître le texte de la recommandation", () => {
    const big = Array.from({ length: 300 }, (_, i) => `${"chemin/tres/long/".repeat(5)}${i}`);
    const { body } = buildIssue(rec({ detail: "Écrire un title de 60 caractères pour la page d'accueil." }), { domain: "e.com" }, { protectedPaths: big, rulesPaths: big });
    expect(body.length).toBeLessThanOrEqual(10_000);
    expect(body).toContain("Écrire un title de 60 caractères pour la page d'accueil.");
    expect(body).toContain("La page n'a aucun title.");
    expect(body).toContain("Recommandation n° rec1");
    expect(body).toContain(AUTOPILOT_GUARDRAILS);
    expect(body).toContain("ne touchez jamais");
    expect(body).toMatch(/… et \d+ autres/);
    expect(body).toContain("n'affirmez que ce qui figure dans les sources du site");
  });

  it("la consigne « rien à modifier » est présente, avec le marqueur et sans pull request", () => {
    const { body } = buildIssue(rec(), { domain: "exemple.com" });
    expect(body).toContain(`« ${NO_CHANGE_MARKER} : »`);
    expect(body).toContain("n'ouvrez PAS de pull request");
    expect(body).toContain("1 à 3 phrases");
  });

  it("la consigne survit au dépassement : seul le texte de la recommandation est tronqué", () => {
    const { body } = buildIssue(rec({ detail: "d".repeat(15_000), rationale: "r".repeat(9000) }), { domain: "e.com" });
    expect(body.length).toBeLessThanOrEqual(10_000);
    expect(body).toContain(`« ${NO_CHANGE_MARKER} : »`);
    expect(body).toContain("Recommandation n° rec1");
    expect(body).toContain(AUTOPILOT_GUARDRAILS);
    expect(body.endsWith(buildWriterGuidelines())).toBe(true);
  });
});

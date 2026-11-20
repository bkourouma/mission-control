import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import {
  deploymentSourceState,
  publishedSha,
  seoDiffChecks,
} from "./deploiements";

describe("version publiée et suivi des déploiements manuels", () => {
  const sha = "a".repeat(40);
  it("attend une fin de workflow avant de contrôler le déploiement", () => {
    expect(deploymentSourceState("in_progress", null)).toBe("WAITING");
    expect(deploymentSourceState("completed", "success")).toBe("CHECKING");
    expect(deploymentSourceState("completed", "failure")).toBe(
      "WORKFLOW_FAILED",
    );
    expect(deploymentSourceState("completed", "cancelled")).toBe(
      "WORKFLOW_FAILED",
    );
  });
  it("ne confond pas un numéro de build ou un SHA court avec la preuve attendue", () => {
    expect(publishedSha({ "x-commit-sha": "abc123" }, "")).toBeNull();
    expect(publishedSha({ "x-commit-sha": sha }, "")).toBe(sha);
    expect(publishedSha({}, `<meta content="${sha}" name="commit-sha">`)).toBe(
      sha,
    );
    expect(publishedSha({}, `<meta name="other" content="${sha}">`)).toBeNull();
  });
  it("exige les contrôles des parcours et du mobile quand les fichiers concernés changent", () => {
    const result = seoDiffChecks([
      "src/app/tarifs/page.tsx",
      "src/app/layout.tsx",
      "README.md",
    ]);
    expect(result.routes).toEqual(["src/app/tarifs/page.tsx"]);
    expect(result.checksRequired).toContain("conversion-path");
    expect(result.checksRequired).toContain("mobile-layout");
    expect(result.metadata).toContain("src/app/layout.tsx");
  });
});

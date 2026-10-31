import { describe, expect, it, vi } from "vitest";
import { AUTOPILOT_GUARDRAILS } from "@/lib/seo-autopilot";
import type { Recommendation } from "../types";
import { createCodeExecutor, type CodeDeps } from "./code";
import { DejaEnCours, PlafondAtteint, PrerequisManquant, type ExecSite } from "./types";

const site: ExecSite = { id: "s1", name: "Exemple", domain: "exemple.com", umamiWebsiteId: "umami-1", gscProperty: null, archivedAt: null };
const rec = { id: "rec1", title: "Titre", detail: "Détail", rationale: "Motif", pageUrl: null, kind: "CODE", status: "IN_PROGRESS" } as unknown as Recommendation;
const repo = { id: "r1", projectId: "p1", fullName: "acme/site", openPrs: 0 };
const roomy = { openPrs: 0, maxOpenPrs: 5, spentUsd: 0, budgetUsd: 15 };

function deps(over: Partial<CodeDeps> = {}): CodeDeps {
  return {
    findRepo: vi.fn(async () => repo),
    loadLimits: vi.fn(async () => roomy),
    runStatus: vi.fn(async () => null),
    createRun: vi.fn(async () => ({ id: "run1" })),
    linkClaudeRun: vi.fn(async () => undefined),
    loadGuidelines: vi.fn(async () => ({})),
    ...over,
  };
}

describe("exécuteur CODE", () => {
  it("a le type CODE et n'est pas en tâche de fond", () => {
    const ex = createCodeExecutor(deps());
    expect(ex.kind).toBe("CODE");
    expect(ex.background).toBeUndefined();
  });

  it("refuse sans dépôt relié", async () => {
    await expect(createCodeExecutor(deps({ findRepo: async () => null })).check(rec, site)).rejects.toBeInstanceOf(PrerequisManquant);
  });

  it("cherche le dépôt par l'identifiant Umami du site, à défaut par l'identifiant du site", async () => {
    const d = deps();
    await createCodeExecutor(d).check(rec, site);
    expect(d.findRepo).toHaveBeenLastCalledWith("umami-1");
    await createCodeExecutor(d).check(rec, { ...site, umamiWebsiteId: null });
    expect(d.findRepo).toHaveBeenLastCalledWith("s1");
  });

  it("explique clairement comment relier le dépôt", async () => {
    await expect(createCodeExecutor(deps({ findRepo: async () => null })).check(rec, site)).rejects.toThrow(/Reliez d'abord le dépôt GitHub du site dans sa page/);
  });

  it("ne compte pas la recommandation elle-même dans les plafonds", async () => {
    const d = deps();
    await createCodeExecutor(d).check(rec, site);
    expect(d.loadLimits).toHaveBeenCalledWith(site, repo, "rec1");
  });

  it.each(["QUEUED", "RUNNING"])("refuse (déjà en cours) si le run Claude précédent est encore %s", async (status) => {
    const d = deps({ runStatus: async () => status });
    await expect(createCodeExecutor(d).check({ ...rec, claudeRunId: "ancien" } as Recommendation, site)).rejects.toBeInstanceOf(DejaEnCours);
    expect(d.loadLimits).not.toHaveBeenCalled();
  });

  it.each(["SUCCESS", "FAILED", "STOPPED", null])("accepte le réessai si le run précédent est terminé (%s) ou disparu", async (status) => {
    const d = deps({ runStatus: async () => status });
    await expect(createCodeExecutor(d).check({ ...rec, claudeRunId: "ancien" } as Recommendation, site)).resolves.toBeUndefined();
  });

  it("refuse quand le plafond de PR ouvertes est atteint", async () => {
    const ex = createCodeExecutor(deps({ loadLimits: async () => ({ ...roomy, openPrs: 5 }) }));
    await expect(ex.check(rec, site)).rejects.toThrow(/plafond de propositions de modification.*reste approuvée/s);
    await expect(ex.check(rec, site)).rejects.toBeInstanceOf(PlafondAtteint);
  });

  it("refuse quand le budget du mois est atteint", async () => {
    const ex = createCodeExecutor(deps({ loadLimits: async () => ({ ...roomy, spentUsd: 15 }) }));
    await expect(ex.check(rec, site)).rejects.toThrow(/budget du mois/);
  });

  it("accepte sous les plafonds", async () => {
    await expect(createCodeExecutor(deps()).check(rec, site)).resolves.toBeUndefined();
  });

  it("crée le run, le rattache et attend", async () => {
    const d = deps();
    const log = vi.fn(async (line: string) => void line);
    const out = await createCodeExecutor(d).run({ rec, site, actionRunId: "a1", log, now: () => new Date() });
    expect(d.createRun).toHaveBeenCalledTimes(1);
    const [projectId, input] = (d.createRun as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { repo: string; title: string; body: string }];
    expect(projectId).toBe("p1");
    expect(input.repo).toBe("acme/site");
    expect(input.title).toBe("SEO : Titre");
    expect(input.body).toContain(AUTOPILOT_GUARDRAILS);
    expect(d.linkClaudeRun).toHaveBeenCalledWith("rec1", "run1");
    expect(out).toMatchObject({ type: "waiting", keepActionRunOpen: true });
    const lines = log.mock.calls.map((c) => c[0]);
    expect(lines.some((l) => l.includes("acme/site"))).toBe(true);
    expect(lines.some((l) => l.includes("runs/run1"))).toBe(true);
  });

  it.each(["HUMAN", "AUTOPILOT"] as const)("injecte les consignes du site dans l'issue (origine %s)", async (origin) => {
    const d = deps({ loadGuidelines: vi.fn(async () => ({ rulesPaths: ["docs/mes-regles.md"], protectedPaths: ["secret-zone/**"] })) });
    await createCodeExecutor(d).run({ rec, site, actionRunId: "a1", log: async () => undefined, now: () => new Date(), origin });
    expect(d.loadGuidelines).toHaveBeenCalledWith("s1");
    const body = (d.createRun as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string;
    expect(body).toContain("docs/mes-regles.md");
    expect(body).toContain("secret-zone/**");
  });

  it("ne bloque pas l'exécution si les consignes du site sont illisibles : repli sur les défauts, avec une trace", async () => {
    const d = deps({ loadGuidelines: vi.fn(async () => Promise.reject(new Error("base indisponible"))) });
    const log = vi.fn(async (line: string) => void line);
    const out = await createCodeExecutor(d).run({ rec, site, actionRunId: "a1", log, now: () => new Date() });
    expect(out).toMatchObject({ type: "waiting" });
    expect(d.createRun).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.some((c) => c[0].includes("illisibles"))).toBe(true);
  });

  it("refuse en cours d'exécution si le dépôt a disparu", async () => {
    const d = deps({ findRepo: async () => null });
    await expect(createCodeExecutor(d).run({ rec, site, actionRunId: "a1", log: async () => undefined, now: () => new Date() })).rejects.toBeInstanceOf(
      PrerequisManquant,
    );
    expect(d.createRun).not.toHaveBeenCalled();
  });
});

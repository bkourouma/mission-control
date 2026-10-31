import { describe, expect, it } from "vitest";
import { evaluateDeployment, filterDeployRuns, resolveDeployment } from "./deploiement";
import type { WorkflowRunLive } from "./ports";

const MERGED = new Date("2026-10-31T10:00:00.000Z");
const at = (minutes: number) => new Date(MERGED.getTime() + minutes * 60_000);
const ctx = (minutes: number, timeoutMinutes = 30) => ({ mergedAt: MERGED, now: at(minutes), timeoutMinutes });

const run = (over: Partial<WorkflowRunLive> = {}): WorkflowRunLive => ({
  id: 1,
  name: "Deploy",
  path: ".github/workflows/deploy.yml",
  status: "COMPLETED",
  conclusion: "SUCCESS",
  url: "https://github.com/o/r/actions/runs/1",
  ...over,
});

describe("evaluateDeployment", () => {
  it("aucune exécution : WAITING avant 5 minutes, NO_WORKFLOW à partir de 5 minutes", () => {
    expect(evaluateDeployment([], ctx(0))).toEqual({ state: "WAITING", url: null });
    expect(evaluateDeployment([], ctx(4.99))).toEqual({ state: "WAITING", url: null });
    expect(evaluateDeployment([], ctx(5)).state).toBe("NO_WORKFLOW");
    expect(evaluateDeployment([], ctx(20)).state).toBe("NO_WORKFLOW");
  });

  it("exécution en file ou en cours : RUNNING avec son adresse", () => {
    expect(evaluateDeployment([run({ status: "QUEUED", conclusion: null, url: "u1" })], ctx(1))).toEqual({ state: "RUNNING", url: "u1" });
    expect(evaluateDeployment([run({ status: "IN_PROGRESS", conclusion: null, url: "u2" })], ctx(10))).toEqual({ state: "RUNNING", url: "u2" });
  });

  it("toutes terminées et réussies : SUCCEEDED", () => {
    expect(evaluateDeployment([run({ url: "a" }), run({ id: 2, url: "b" })], ctx(3)).state).toBe("SUCCEEDED");
  });

  it("une réussie et une encore en cours : RUNNING", () => {
    expect(evaluateDeployment([run(), run({ id: 2, status: "IN_PROGRESS", conclusion: null, url: "z" })], ctx(3))).toEqual({ state: "RUNNING", url: "z" });
  });

  it("un échec net : FAILED avec l'adresse de cette exécution, même si d'autres tournent", () => {
    expect(evaluateDeployment([run(), run({ id: 2, conclusion: "FAILURE", url: "ko" })], ctx(2))).toEqual({ state: "FAILED", url: "ko" });
    expect(evaluateDeployment([run({ conclusion: "FAILURE", url: "f" }), run({ id: 2, status: "IN_PROGRESS", conclusion: null })], ctx(2))).toEqual({ state: "FAILED", url: "f" });
  });

  it("une exécution annulée est incertaine, jamais un échec : on attend, jusqu'au délai", () => {
    const cancelled = [run({ id: 4, conclusion: "CANCELLED", url: "c" })];
    expect(evaluateDeployment(cancelled, ctx(2))).toEqual({ state: "RUNNING", url: "c" });
    expect(evaluateDeployment(cancelled, ctx(31)).state).toBe("TIMEOUT");
    // Une exécution plus récente du même workflow la remplace.
    expect(evaluateDeployment([...cancelled, run({ id: 5, status: "IN_PROGRESS", conclusion: null, url: "n" })], ctx(2))).toEqual({ state: "RUNNING", url: "n" });
    expect(evaluateDeployment([...cancelled, run({ id: 5, url: "ok" })], ctx(2))).toEqual({ state: "SUCCEEDED", url: "ok" });
    // Une exécution plus ancienne ne la remplace pas.
    expect(evaluateDeployment([run({ id: 1 }), ...cancelled], ctx(2)).state).toBe("RUNNING");
  });

  it("un échec passe avant le délai dépassé", () => {
    expect(evaluateDeployment([run({ conclusion: "FAILURE" })], ctx(120)).state).toBe("FAILED");
  });

  it("délai dépassé sans exécution terminée : TIMEOUT (frontière stricte à 30 minutes)", () => {
    const running = [run({ status: "IN_PROGRESS", conclusion: null })];
    expect(evaluateDeployment(running, ctx(30)).state).toBe("RUNNING");
    expect(evaluateDeployment(running, ctx(30.01)).state).toBe("TIMEOUT");
    expect(evaluateDeployment([], ctx(31)).state).toBe("TIMEOUT");
  });

  it("des exécutions terminées longtemps après le délai : SUCCEEDED (le délai dépassé est réévalué)", () => {
    expect(evaluateDeployment([run()], ctx(90)).state).toBe("SUCCEEDED");
  });

  it("une conclusion indéterminée (OTHER) ne compte ni pour ni contre", () => {
    expect(evaluateDeployment([run({ conclusion: "OTHER" })], ctx(1)).state).toBe("WAITING");
    expect(evaluateDeployment([run({ conclusion: "OTHER" })], ctx(6)).state).toBe("NO_WORKFLOW");
    expect(evaluateDeployment([run({ conclusion: "OTHER" }), run({ id: 2 })], ctx(6)).state).toBe("SUCCEEDED");
  });
});

describe("filterDeployRuns", () => {
  const runs = [run({ id: 1, name: "Deploy", path: ".github/workflows/deploy.yml" }), run({ id: 2, name: "CI", path: ".github/workflows/ci.yml" })];
  it("sans réglage : seuls les workflows de déploiement sont reconnus", () => {
    expect(filterDeployRuns(runs, null).map((r) => r.id)).toEqual([1]);
    const more = [
      run({ id: 3, name: "Mise en ligne", path: ".github/workflows/cd.yml" }),
      run({ id: 4, name: "Déploiement production", path: undefined }),
      run({ id: 5, name: "Build", path: ".github/workflows/build.yml" }),
      run({ id: 6, name: "Lint (cdn check)", path: ".github/workflows/lint.yml" }),
      run({ id: 7, name: "CD", path: undefined }),
    ];
    expect(filterDeployRuns(more, null).map((r) => r.id)).toEqual([3, 4, 7]);
    expect(filterDeployRuns([run({ name: "CI", path: ".github/workflows/ci.yml" })], null)).toEqual([]);
  });
  it("par nom, sans tenir compte de la casse", () => expect(filterDeployRuns(runs, "deploy").map((r) => r.id)).toEqual([1]));
  it("par nom de fichier ou chemin", () => {
    expect(filterDeployRuns(runs, "CI.yml").map((r) => r.id)).toEqual([2]);
    expect(filterDeployRuns(runs, ".github/workflows/deploy.yml").map((r) => r.id)).toEqual([1]);
  });
  it("aucune correspondance : vide", () => expect(filterDeployRuns(runs, "autre")).toEqual([]));
});

describe("resolveDeployment (chaînes de workflows)", () => {
  const ci = (over: Partial<WorkflowRunLive> = {}) => run({ id: 10, name: "CI", path: ".github/workflows/ci.yml", ...over });
  const dep = (over: Partial<WorkflowRunLive> = {}) => run({ id: 20, name: "Deploy", path: ".github/workflows/deploy.yml", ...over });
  const o = (minutes: number, extra: { upstreamDoneAt?: Date | null; deployWorkflow?: string | null } = {}) => ({
    deployWorkflow: extra.deployWorkflow ?? null,
    mergedAt: MERGED,
    now: at(minutes),
    timeoutMinutes: 30,
    upstreamDoneAt: extra.upstreamDoneAt,
  });

  it("l'échec d'une CI sans lien avec le déploiement ne conclut jamais à FAILED", () => {
    expect(resolveDeployment([ci({ conclusion: "FAILURE" })], o(2)).state).toBe("WAITING");
    expect(resolveDeployment([ci({ conclusion: "FAILURE" })], o(8)).state).toBe("NO_WORKFLOW");
    expect(resolveDeployment([ci({ conclusion: "FAILURE" }), dep()], o(8)).state).toBe("SUCCEEDED");
  });

  it("un échec du workflow de déploiement reste un échec", () => {
    expect(resolveDeployment([ci(), dep({ conclusion: "FAILURE", url: "ko" })], o(8))).toMatchObject({ state: "FAILED", url: "ko" });
  });

  it("amont en cours et déploiement pas encore démarré : RUNNING, ni WAITING ni NO_WORKFLOW", () => {
    const runs = [ci({ status: "IN_PROGRESS", conclusion: null, url: "amont" })];
    expect(resolveDeployment(runs, o(2))).toMatchObject({ state: "RUNNING", url: "amont" });
    expect(resolveDeployment(runs, o(12))).toMatchObject({ state: "RUNNING" });
    expect(resolveDeployment(runs, o(31)).state).toBe("TIMEOUT");
  });

  it("amont terminé : fenêtre de découverte avant NO_WORKFLOW quand l'appelant mémorise le moment", () => {
    const runs = [ci()];
    const r1 = resolveDeployment(runs, o(9, { upstreamDoneAt: null }));
    expect(r1).toMatchObject({ state: "WAITING", upstreamDoneAt: at(9) });
    expect(resolveDeployment(runs, o(13.9, { upstreamDoneAt: at(9) })).state).toBe("WAITING");
    expect(resolveDeployment(runs, o(14, { upstreamDoneAt: at(9) })).state).toBe("NO_WORKFLOW");
    // Le déploiement chaîné apparaît dans la fenêtre.
    expect(resolveDeployment([...runs, dep({ status: "QUEUED", conclusion: null })], o(10, { upstreamDoneAt: at(9) })).state).toBe("RUNNING");
  });

  it("sans mémoire du moment (retour arrière), pas de fenêtre supplémentaire", () => {
    expect(resolveDeployment([ci()], o(8)).state).toBe("NO_WORKFLOW");
  });

  it("succès du déploiement pendant que la CI tourne encore dans les 5 premières minutes : on attend", () => {
    const runs = [dep(), ci({ status: "IN_PROGRESS", conclusion: null })];
    expect(resolveDeployment(runs, o(3)).state).toBe("RUNNING");
    expect(resolveDeployment(runs, o(6)).state).toBe("SUCCEEDED");
  });

  it("avec un workflow de déploiement choisi, les autres sont l'amont", () => {
    const runs = [ci({ conclusion: "FAILURE" })];
    expect(resolveDeployment(runs, o(8, { deployWorkflow: "deploy.yml" })).state).toBe("NO_WORKFLOW");
  });
});

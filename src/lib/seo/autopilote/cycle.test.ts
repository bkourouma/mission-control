import { afterEach, describe, expect, it, vi } from "vitest";
import { runAutopilotCycle, type StepFn } from "./cycle";
import { collectVerifications, startVerifications } from "./verificateur";
import { CYCLE_STEPS, STEPS_ACTIVE_WHEN_DISABLED, type CycleStep, type StepContext, type StepOutcome } from "./types";

const ok = async (): Promise<StepOutcome> => ({ processed: 1, notes: ["fait"], errors: [] });
const enabled = async () => ({ enabled: true });
const disabled = async () => ({ enabled: false });
const NOW = new Date("2026-11-02T10:00:00Z");

function recorder() {
  const calls: CycleStep[] = [];
  const steps: Partial<Record<CycleStep, (ctx: StepContext) => Promise<StepOutcome>>> = {};
  for (const s of CYCLE_STEPS) {
    steps[s] = async () => {
      calls.push(s);
      return ok();
    };
  }
  return { calls, steps };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runAutopilotCycle", () => {
  it("exécute les 9 étapes dans l'ordre", async () => {
    const { calls, steps } = recorder();
    const r = await runAutopilotCycle({ now: NOW, steps, loadPolicy: enabled });
    expect(calls).toEqual([...CYCLE_STEPS]);
    expect(r.steps.map((s) => s.step)).toEqual([...CYCLE_STEPS]);
    expect(r.steps.every((s) => s.processed === 1 && !s.skipped)).toBe(true);
    expect(r.finishedAt.getTime()).toBeGreaterThanOrEqual(r.startedAt.getTime());
  });

  it("transmet la date injectée aux étapes", async () => {
    let seen: Date | null = null;
    await runAutopilotCycle({
      now: NOW,
      loadPolicy: enabled,
      steps: {
        events: async (ctx) => {
          seen = ctx.now;
          return ok();
        },
      },
    });
    expect(seen).toBe(NOW);
  });

  it("une étape qui lève n'arrête pas les suivantes et son message est masqué", async () => {
    const { calls, steps } = recorder();
    steps.approval = async () => {
      throw new Error("échec avec ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    };
    const r = await runAutopilotCycle({ now: NOW, steps, loadPolicy: enabled });
    expect(calls).toEqual(CYCLE_STEPS.filter((s) => s !== "approval"));
    const approval = r.steps.find((s) => s.step === "approval")!;
    expect(approval.errors).toHaveLength(1);
    expect(approval.errors[0]).toContain("échec");
    expect(approval.errors[0]).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("coupe-circuit : seules deploy, post-deploy et rollback s'exécutent", async () => {
    const { calls, steps } = recorder();
    const r = await runAutopilotCycle({ now: NOW, steps, loadPolicy: disabled });
    expect(calls).toEqual([...STEPS_ACTIVE_WHEN_DISABLED]);
    expect(calls).toEqual(["deploy", "post-deploy", "rollback"]);
    for (const s of r.steps) {
      if (STEPS_ACTIVE_WHEN_DISABLED.includes(s.step)) expect(s.skipped).toBeUndefined();
      else expect(s.skipped).toBe("KILL_SWITCH");
    }
  });

  it("échec de lecture de la politique : même comportement, erreur notée", async () => {
    const { calls, steps } = recorder();
    const r = await runAutopilotCycle({
      now: NOW,
      steps,
      loadPolicy: async () => {
        throw new Error("base injoignable");
      },
    });
    expect(calls).toEqual(["deploy", "post-deploy", "rollback"]);
    const skipped = r.steps.filter((s) => s.skipped === "KILL_SWITCH");
    expect(skipped).toHaveLength(6);
    // L'erreur n'est notée qu'une fois (première étape sautée), pas une fois par étape.
    expect(skipped.flatMap((s) => s.errors)).toHaveLength(1);
    expect(skipped[0].errors[0]).toContain("base injoignable");
  });

  it("par défaut, les étapes pas encore écrites sont neutres", async () => {
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "");
    // Fusion, déploiement, contrôle en ligne, retour arrière et états des lieux ont leurs propres tests (ils lisent la base et l'environnement).
    const writtenElsewhere = ["merge", "deploy", "post-deploy", "rollback", "reports"];
    const neutral = async () => ({ processed: 0, notes: [], errors: [] });
    // Les étapes de vérification lisent la base : dépendances factices (aucune recommandation prête).
    const noDeps = { listRecommendations: async () => [] };
    const steps: Partial<Record<CycleStep, StepFn>> = {
      ...Object.fromEntries(writtenElsewhere.map((step) => [step, neutral])),
      "verification-start": (c) => startVerifications(c, noDeps),
      "verification-collect": (c) => collectVerifications(c, noDeps),
    };
    const r = await runAutopilotCycle({ now: NOW, loadPolicy: enabled, steps });
    expect(r.steps).toHaveLength(CYCLE_STEPS.length);
    for (const s of r.steps) {
      expect(s.processed).toBe(0);
      expect(s.notes).toEqual([]);
      expect(s.errors).toEqual([]);
      // Détection d'événements et approbation exigent MC_SEO_AUTONOMY_ENABLED (absente ici) : elles se déclarent « sautées ».
      if (s.step === "events" || s.step === "approval") expect(s.skipped).toBe("KILL_SWITCH");
      else expect(s.skipped).toBeUndefined();
    }
  });
});

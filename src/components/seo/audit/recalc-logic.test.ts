import { describe, expect, it } from "vitest";
import { RECALC_MAX_MS, RECALC_MESSAGE, RECALC_POLL_MS, RECALC_TIMEOUT_MESSAGE, recalcBannerText, recalcDecision } from "./recalc-logic";
import { startPoller } from "./runs-logic";
import type { PollStep } from "./runs-logic";

describe("recalc-logic", () => {
  it("durées : 5 s et 3 minutes", () => {
    expect(RECALC_POLL_MS).toBe(5000);
    expect(RECALC_MAX_MS).toBe(180_000);
  });
  it("libellés selon l'arrêt de sécurité", () => {
    expect(recalcBannerText(false)).toBe(RECALC_MESSAGE);
    expect(recalcBannerText(true)).toBe(RECALC_TIMEOUT_MESSAGE);
    expect(RECALC_TIMEOUT_MESSAGE).toBe("Le recalcul est confié au service de traitement en arrière-plan ; s'il ne se termine pas, prévenez votre prestataire technique.");
    expect(RECALC_MESSAGE).toBe("Recalcul de l'audit en cours : les chiffres vont se mettre à jour dans quelques secondes.");
  });
  it("décisions", () => {
    expect(recalcDecision(true)).toBe("continue");
    expect(recalcDecision(false)).toBe("stop");
  });
});

/** Minuterie manuelle : une seule minuterie en attente à la fois, déclenchée à la main. */
function faux() {
  let t = 0;
  let pending: { fn: () => void; at: number } | null = null;
  let compteur = 0;
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      pending = { fn, at: t + ms };
      compteur += 1;
      return compteur;
    },
    clearTimer: () => {
      pending = null;
    },
    get hasTimer() {
      return pending !== null;
    },
    async avancer() {
      if (!pending) return;
      const p = pending;
      pending = null;
      t = p.at;
      p.fn();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

describe("startPoller", () => {
  it("enchaîne les tours jusqu'à « stop »", async () => {
    const f = faux();
    const suites: PollStep[] = ["continue", "continue", "stop"];
    let n = 0;
    startPoller({ intervalMs: 5000, maxMs: 180_000, step: async () => suites[n++], ...f });
    expect(f.hasTimer).toBe(true);
    await f.avancer();
    await f.avancer();
    expect(f.hasTimer).toBe(true);
    await f.avancer();
    expect(n).toBe(3);
    expect(f.hasTimer).toBe(false);
  });

  it("ignore une erreur réseau et retente", async () => {
    const f = faux();
    let n = 0;
    startPoller({
      intervalMs: 3000,
      maxMs: 100_000,
      step: async () => {
        n += 1;
        if (n === 1) throw new Error("réseau");
        return "stop";
      },
      ...f,
    });
    await f.avancer();
    expect(f.hasTimer).toBe(true);
    await f.avancer();
    expect(n).toBe(2);
    expect(f.hasTimer).toBe(false);
  });

  it("arrêt de sécurité : onTimeout appelé une fois puis plus de minuterie", async () => {
    const f = faux();
    let timeouts = 0;
    startPoller({ intervalMs: 60_000, maxMs: 180_000, step: async () => "continue", onTimeout: () => (timeouts += 1), ...f });
    await f.avancer();
    await f.avancer();
    expect(timeouts).toBe(0);
    await f.avancer();
    expect(timeouts).toBe(1);
    expect(f.hasTimer).toBe(false);
  });

  it("l'arrêt (démontage) annule la minuterie et ignore un tour en vol", async () => {
    const f = faux();
    let n = 0;
    const arreter = startPoller({ intervalMs: 3000, maxMs: 100_000, step: async () => ((n += 1), "continue" as PollStep), ...f });
    arreter();
    expect(f.hasTimer).toBe(false);
    await f.avancer();
    expect(n).toBe(0);
  });
});

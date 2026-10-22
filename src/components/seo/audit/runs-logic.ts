import type { AuditStatusValue } from "@/lib/seo/audit/types";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import type { AuditRunApi } from "./api";
import type { RunProgressView } from "./types";

/** Logique pure du lancement et du suivi des audits (aucun accès réseau ni DOM). */

/** Vrai si l'audit est en file ou en cours. */
export function isRunActive(status: AuditStatusValue): boolean {
  return status === "QUEUED" || status === "RUNNING";
}

/** Vue de progression d'un audit actif ; null s'il n'est ni en file ni en cours. */
export function toRunProgressView(run: AuditRunApi): RunProgressView | null {
  if (run.status !== "QUEUED" && run.status !== "RUNNING") return null;
  const max = run.progress.maxPages;
  return {
    auditId: run.id,
    status: run.status,
    trigger: run.trigger,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    pagesCrawled: run.progress.pagesCrawled,
    pagesDiscovered: run.progress.pagesDiscovered,
    maxPages: typeof max === "number" && max > 0 ? max : DEFAULT_AUDIT_SETTINGS.maxPages,
  };
}

const instant = (iso: string | null): number => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** L'audit en file ou en cours le plus récent (selon la date de mise en file) ; undefined s'il n'y en a pas. */
export function activeRun(runs: readonly AuditRunApi[]): AuditRunApi | undefined {
  let best: AuditRunApi | undefined;
  for (const r of runs) {
    if (!isRunActive(r.status)) continue;
    if (!best || instant(r.queuedAt) > instant(best.queuedAt)) best = r;
  }
  return best;
}

// ───────────── Interrogation périodique (partagée par le suivi d'audit et le bandeau de recalcul) ─────────────

/** Résultat d'une interrogation : poursuivre ou s'arrêter (la condition attendue est atteinte). */
export type PollStep = "continue" | "stop";

export type PollerOptions = {
  /** Une interrogation. Une exception (erreur réseau) est ignorée : nouvelle tentative au prochain tour. */
  step: () => Promise<PollStep>;
  intervalMs: number;
  /** Arrêt de sécurité : durée maximale d'interrogation. */
  maxMs: number;
  /** Appelé une fois si l'arrêt de sécurité est atteint. */
  onTimeout?: () => void;
  /** Horloge, minuterie et annulation injectables (tests). */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

/**
 * Interroge à intervalles réguliers par des minuteries enchaînées (jamais deux interrogations en parallèle).
 * Renvoie la fonction d'arrêt, à appeler au démontage : après l'arrêt, plus aucune minuterie ni aucun effet.
 */
export function startPoller(options: PollerOptions): () => void {
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const debut = now();
  let arrete = false;
  let handle: unknown = null;

  const planifier = () => {
    handle = setTimer(tour, options.intervalMs);
  };

  async function tour() {
    handle = null;
    if (arrete) return;
    let suite: PollStep = "continue";
    try {
      suite = await options.step();
    } catch {
      suite = "continue";
    }
    if (arrete) return;
    if (suite === "stop") {
      arrete = true;
      return;
    }
    if (now() - debut >= options.maxMs) {
      arrete = true;
      options.onTimeout?.();
      return;
    }
    planifier();
  }

  planifier();
  return () => {
    arrete = true;
    if (handle !== null) clearTimer(handle);
    handle = null;
  };
}

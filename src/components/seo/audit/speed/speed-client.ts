/**
 * Client navigateur des mesures de vitesse : lance une mesure et relit la synthèse.
 * `requestMeasure` ne lève jamais : toute erreur devient un `MeasureOutcome` au message français, sans secret.
 */
import { api, ApiError } from "@/lib/api-client";
import type { SpeedSummary } from "@/lib/seo/speed/read-types";

export type ForceUsageView = { used: number; max: number };

export type MeasureOutcome =
  | { kind: "started"; planned: number; alreadyMeasured: number; forceLimit: ForceUsageView | null }
  | { kind: "nothing"; message: string; alreadyMeasured: number; forceLimit: ForceUsageView | null }
  | { kind: "running"; message: string } // 409
  | { kind: "limit"; message: string } // 429
  | { kind: "error"; message: string }; // tout le reste

type MeasureResponse = {
  started?: boolean;
  planned?: number;
  alreadyMeasured?: number;
  message?: string;
  forceLimit?: { used?: unknown; max?: unknown } | null;
};

const MESSAGE_RESEAU = "La mesure n'a pas pu être lancée. Vérifiez votre connexion puis réessayez.";

function toForceView(raw: MeasureResponse["forceLimit"]): ForceUsageView | null {
  if (!raw || typeof raw.used !== "number" || typeof raw.max !== "number") return null;
  return { used: raw.used, max: raw.max };
}

/** Lance une mesure : toute la série du site, ou une seule page (`url`), éventuellement forcée. */
export async function requestMeasure(siteId: string, opts?: { url?: string; force?: boolean }): Promise<MeasureOutcome> {
  const body: { url?: string; force?: boolean } = {};
  if (opts?.url !== undefined) body.url = opts.url;
  if (opts?.force !== undefined) body.force = opts.force;
  try {
    const res = await api<MeasureResponse>(`/api/seo/${encodeURIComponent(siteId)}/audit/speed/mesure`, {
      method: "POST",
      body: Object.keys(body).length > 0 ? body : undefined,
    });
    const forceLimit = toForceView(res.forceLimit);
    const alreadyMeasured = typeof res.alreadyMeasured === "number" ? res.alreadyMeasured : 0;
    if (res.started === false) {
      return {
        kind: "nothing",
        message: typeof res.message === "string" && res.message ? res.message : "Toutes les pages ont déjà été mesurées aujourd'hui.",
        alreadyMeasured,
        forceLimit,
      };
    }
    return { kind: "started", planned: typeof res.planned === "number" ? res.planned : 0, alreadyMeasured, forceLimit };
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 409) return { kind: "running", message: err.message };
      if (err.status === 429) return { kind: "limit", message: err.message };
      return { kind: "error", message: err.message };
    }
    return { kind: "error", message: MESSAGE_RESEAU };
  }
}

/** Relit la synthèse de vitesse du site (sert à suivre `running`). */
export async function fetchSpeedSummary(siteId: string): Promise<SpeedSummary> {
  return api<SpeedSummary>(`/api/seo/${encodeURIComponent(siteId)}/audit/speed`);
}

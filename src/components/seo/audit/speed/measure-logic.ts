/**
 * Logique pure des mesures de vitesse : échec durable d'une page et messages d'issue d'une demande de mesure.
 */
import type { SpeedHistoryPoint } from "@/lib/seo/speed/read-types";
import type { MeasureOutcome } from "./speed-client";

export const SUMMARY_POLL_MS = 5000;
export const MAX_POLL_MS = 15 * 60_000;

export const POLL_TIMEOUT_MESSAGE = "La mesure prend plus de temps que prévu ; elle se poursuit en arrière-plan. Revenez dans quelques minutes.";

/** Vrai si les `minDays` derniers points (historique trié du plus ancien au plus récent) sont tous en erreur. */
export function isDurableFailure(points: SpeedHistoryPoint[], minDays = 3): boolean {
  if (points.length < minDays) return false;
  return points.slice(-minDays).every((p) => p.error != null);
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

export type OutcomeTone = "success" | "info" | "warning" | "error";

export function describeOutcome(o: MeasureOutcome): { tone: OutcomeTone; text: string } {
  switch (o.kind) {
    case "started": {
      const debut = `Mesure lancée : ${pluriel(o.planned, "page en cours de mesure", "pages en cours de mesure")}.`;
      const deja = o.alreadyMeasured > 0 ? ` ${pluriel(o.alreadyMeasured, "déjà mesurée", "déjà mesurées")} aujourd'hui.` : "";
      return { tone: "success", text: debut + deja };
    }
    case "nothing":
      return { tone: "info", text: "Toutes les pages ont déjà été mesurées aujourd'hui." };
    case "running":
      return { tone: "info", text: "Une mesure est déjà en cours." };
    case "limit":
      return {
        tone: "warning",
        text: o.message || "La limite de 10 mesures forcées par jour pour ce site est atteinte. Réessayez demain.",
      };
    case "error":
      return { tone: "error", text: o.message || "La mesure n'a pas pu être lancée. Réessayez dans un instant." };
  }
}

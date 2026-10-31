/**
 * Détection des événements d'un site (relevé de positions, audit terminé, changement Search Console significatif, alerte critique,
 * rapport d'agent) qui déclenchent un passage du superviseur. Rempli par la détection d'événements de l'autopilote.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { DetectedSiteEvent, GSC_SIGNIFICANCE, GscWindow, SiteEventCursors, StepContext, StepOutcome } from "./types";

export async function detectSiteEvents(siteId: string, now?: Date): Promise<{ events: DetectedSiteEvent[]; cursors: SiteEventCursors }> {
  void siteId;
  void now;
  throw new NonImplemente("detectSiteEvents");
}

export function isGscChangeSignificant(current: GscWindow, previous: GscWindow, thresholds?: typeof GSC_SIGNIFICANCE): boolean {
  void current;
  void previous;
  void thresholds;
  throw new NonImplemente("isGscChangeSignificant");
}

export async function runEventTriggers(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}

/**
 * Alertes WhatsApp de l'autopilote (événements notables) et résumé hebdomadaire du lundi. Rempli par les notifications de l'autopilote ;
 * `collectAutopilotAlerts` sera appelée par le moteur d'alertes.
 */
import type { PendingAlert } from "@/lib/alerts/rules";
import { NonImplemente } from "./erreurs";
import type { WeeklySummary } from "./types";

export async function collectAutopilotAlerts(
  settings: { alertAutopilot: boolean; autopilotWeekly: boolean },
  ctx: { now: Date; since: Date; appUrl: string },
): Promise<PendingAlert[]> {
  void settings;
  void ctx;
  return [];
}

export async function buildWeeklySummary(now: Date): Promise<WeeklySummary> {
  void now;
  throw new NonImplemente("buildWeeklySummary");
}

export function renderWeeklySummary(summary: WeeklySummary, appUrl: string): string {
  void summary;
  void appUrl;
  throw new NonImplemente("renderWeeklySummary");
}

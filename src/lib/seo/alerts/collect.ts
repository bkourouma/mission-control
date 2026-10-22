/**
 * Collecte des alertes SEO à envoyer par WhatsApp : résultats déjà enregistrés comme SeoAlert et pas encore notifiés,
 * récapitulatif hebdomadaire, rappels de tâches du plan d'actions. Branché dans `collectAlerts` (moteur d'alertes) quand
 * `settings.alertSeo` est activé ; l'envoi, le dédoublonnage et les heures calmes restent ceux du moteur.
 */
import type { AlertSettings } from "@/generated/prisma/client";
import type { PendingAlert } from "@/lib/alerts/rules";

// Paramètres non utilisés tant que la collecte n'est pas écrite : la signature est déjà celle du moteur.
/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export async function collectSeoAlerts(_settings: AlertSettings, _ctx: { now: Date; appUrl: string; since?: Date }): Promise<PendingAlert[]> {
  return [];
}

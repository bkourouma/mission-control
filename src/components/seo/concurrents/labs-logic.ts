/** Logique pure de l'affichage des appels Labs (état du bouton de lancement, dates). Testée dans labs-logic.test.ts. */
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import type { LabsEnvelope } from "@/lib/seo/competitors-types";

export interface LaunchPlan {
  /** Un bouton de lancement est proposé. */
  show: boolean;
  /** Le bouton est utilisable (sinon grisé, avec la raison dans l'encadré). */
  enabled: boolean;
  /** Relancer = actualiser (données encore valides) : appel payant explicitement demandé. */
  refresh: boolean;
  /** Estimation en dollars à afficher dans le bouton ; null = ne pas l'afficher. */
  estimateUsd: number | null;
}

/**
 * Que proposer selon l'enveloppe ?
 *  - `needs_call` : lancer, avec l'estimation ;
 *  - `ready` (données fraîches) : actualiser (le prix n'est affiché que s'il est connu, c.-à-d. > 0) ;
 *  - `not_configured`, `cap_reached` : bouton affiché mais grisé ;
 *  - `unsupported_location` : aucun bouton.
 */
export function launchPlan(envelope: LabsEnvelope<unknown> | null): LaunchPlan {
  if (!envelope) return { show: false, enabled: false, refresh: false, estimateUsd: null };
  switch (envelope.status) {
    case "needs_call":
      return { show: true, enabled: true, refresh: false, estimateUsd: envelope.estimateUsd };
    case "ready":
      return { show: true, enabled: true, refresh: true, estimateUsd: envelope.estimateUsd > 0 ? envelope.estimateUsd : null };
    case "not_configured":
    case "cap_reached":
      return { show: true, enabled: false, refresh: envelope.fresh, estimateUsd: envelope.estimateUsd > 0 ? envelope.estimateUsd : null };
    case "unsupported_location":
    default:
      return { show: false, enabled: false, refresh: false, estimateUsd: null };
  }
}

const TZ = "Europe/Paris";
const DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "numeric", month: "long" });
const DATE_YEAR = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
const YEAR = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, year: "numeric" });

/** « 2026-10-12T08:00:00.000Z » → « 12 octobre » (avec l'année si elle diffère de `now`). Texte vide si illisible. */
export function formatCollectDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return (YEAR.format(d) === YEAR.format(now) ? DATE : DATE_YEAR).format(d);
}

/** Phrase « Données du 12 octobre, valables jusqu'au 11 novembre. » (ou « … qui ne sont plus à jour depuis le … »). */
export function freshnessSentence(envelope: Pick<LabsEnvelope<unknown>, "collectedAt" | "expiresAt" | "fresh">, now: Date = new Date()): string {
  const collected = formatCollectDate(envelope.collectedAt, now);
  if (!collected) return "";
  const expires = formatCollectDate(envelope.expiresAt, now);
  if (envelope.fresh) return expires ? `Données du ${collected}, valables jusqu'au ${expires}.` : `Données du ${collected}.`;
  return expires ? `Données du ${collected}, qui ne sont plus à jour depuis le ${expires}.` : `Données du ${collected}, qui ne sont plus à jour.`;
}

/** Message d'erreur d'API présentable : le message du serveur s'il est rédigé, sinon une phrase simple (jamais « Erreur 500 »). */
export function labsErrorMessage(error: unknown): string {
  const generic = "Le service est momentanément indisponible. Réessayez dans un instant.";
  if (!(error instanceof Error) || !error.message) return generic;
  const message = error.message.trim();
  if (!message) return generic;
  const status = "status" in error && typeof error.status === "number" ? error.status : null;
  return readableMessage("concurrents", status, message);
}

/** Parts (fractions 0..1) de chaque valeur dans le total ; tout à 0 si le total est nul. */
export function sharesOf(values: readonly number[]): number[] {
  const total = values.reduce((sum, v) => sum + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  return values.map((v) => (total > 0 && Number.isFinite(v) && v > 0 ? v / total : 0));
}

/** Adresse lisible pour un tableau : sans protocole ni « www. » ni barre finale, tronquée à `max` caractères avec « … ». */
export function displayUrl(url: string, max = 60): string {
  const text = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

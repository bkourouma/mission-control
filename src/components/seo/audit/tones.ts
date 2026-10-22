/**
 * Couleurs communes du kit Audit (jetons du thème uniquement : urgent, high, info, ok). La couleur n'est jamais seule :
 * chaque usage ajoute un libellé ou une icône.
 */
import type { AuditSeverity, HealthBand } from "@/lib/seo/audit/types";

export type Tone = "good" | "neutral" | "warn" | "bad";

/** Niveau d'un problème : Erreur = rouge, Avertissement = orange, Remarque = bleu. */
export const SEVERITY_TEXT: Record<AuditSeverity, string> = { ERROR: "text-urgent", WARNING: "text-high", NOTICE: "text-info" };
export const SEVERITY_BADGE: Record<AuditSeverity, string> = {
  ERROR: "bg-urgent/10 text-urgent",
  WARNING: "bg-high/10 text-high",
  NOTICE: "bg-info/10 text-info",
};
export const SEVERITY_BAR: Record<AuditSeverity, string> = { ERROR: "bg-urgent", WARNING: "bg-high", NOTICE: "bg-info" };

/** Tranche du score de santé : faible = rouge, moyen = orange, bon = bleu, excellent = vert. */
export const HEALTH_BAND_TEXT: Record<HealthBand, string> = { faible: "text-urgent", moyen: "text-high", bon: "text-info", excellent: "text-ok" };
export const HEALTH_BAND_STROKE: Record<HealthBand, string> = { faible: "stroke-urgent", moyen: "stroke-high", bon: "stroke-info", excellent: "stroke-ok" };

export const TONE_BAR: Record<Tone, string> = { good: "bg-ok", neutral: "bg-muted-foreground/50", warn: "bg-high", bad: "bg-urgent" };
export const TONE_TEXT: Record<Tone, string> = { good: "text-ok", neutral: "text-muted-foreground", warn: "text-high", bad: "text-urgent" };

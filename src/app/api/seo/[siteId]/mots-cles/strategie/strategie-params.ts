/**
 * Lecture et validation (pures) des paramètres de la stratégie de contenu : `?limite=` (GET) et corps JSON (POST).
 *
 * Corps du POST : union discriminée sur `action` (`quote`, `start`, `resume`). Les graines, le lieu et la langue sont validés
 * par `contentStrategyRequestSchema` (1 à 5 graines normalisées, sans doublon). Toute erreur de saisie est une erreur
 * zod ou une `HttpError(400)` au message français, traduite en 400 par la route.
 */
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { contentStrategyRequestSchema } from "@/lib/seo/keywords-research/types";

export const STRATEGY_DEFAULT_LIMIT = 20;
export const STRATEGY_MAX_LIMIT = 50;

/** `?limite=` : entier de 1 à 50 (20 par défaut). */
export function parseStrategyLimit(raw: string | null): number {
  if (raw === null) return STRATEGY_DEFAULT_LIMIT;
  const text = raw.trim();
  const n = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > STRATEGY_MAX_LIMIT) {
    throw new HttpError(400, `La limite doit être un nombre entier de 1 à ${STRATEGY_MAX_LIMIT}.`);
  }
  return n;
}

const ACTION_INVALID = "Action inconnue : indiquez « quote » (devis), « start » (lancement) ou « resume » (reprise).";

const maxCostField = z
  .number({ error: "Le plafond de coût est invalide." })
  .finite("Le plafond de coût est invalide.")
  .min(0, "Le plafond de coût est invalide.")
  .optional();

const quoteBodySchema = contentStrategyRequestSchema.extend({ action: z.literal("quote") });
const startBodySchema = contentStrategyRequestSchema.extend({ action: z.literal("start"), maxCostUsd: maxCostField });
const resumeBodySchema = z.object({
  action: z.literal("resume"),
  strategyId: z
    .string({ error: "L'identifiant de la stratégie est manquant." })
    .trim()
    .min(1, "L'identifiant de la stratégie est manquant.")
    .max(100, "L'identifiant de la stratégie est invalide."),
  maxCostUsd: maxCostField,
});

export const strategyBodySchema = z.discriminatedUnion("action", [quoteBodySchema, startBodySchema, resumeBodySchema], { error: ACTION_INVALID });

export type StrategyBody = z.infer<typeof strategyBodySchema>;

/** Valide le corps du POST ; lève une erreur zod (400, message français) s'il est invalide. */
export function parseStrategyBody(raw: unknown): StrategyBody {
  return strategyBodySchema.parse(raw);
}

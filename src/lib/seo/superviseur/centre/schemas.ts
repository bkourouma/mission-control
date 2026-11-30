import { z } from "zod";
import { CENTRE_ACTION_IDS, CENTRE_DECLENCHEURS_CLIENT, CENTRE_MAX_SITES } from "./types";

/** Schémas Zod d'entrée des routes du centre (voir `src/app/api/seo/superviseur/centre/**`). */

const actionId = z.enum(CENTRE_ACTION_IDS, { error: "Action inconnue." });
const siteId = z.string({ error: "Identifiant de site invalide." }).trim().min(1, "Un identifiant de site ne peut pas être vide.").max(200);
const siteIds = z
  .array(siteId, { error: "« siteIds » doit être une liste d'identifiants." })
  .min(1, "Choisissez au moins un site.")
  .max(CENTRE_MAX_SITES, `${CENTRE_MAX_SITES} sites au plus par lancement.`);
const montant = z.number({ error: "Le plafond doit être un nombre." }).finite().min(0, "Le plafond ne peut pas être négatif.").max(10_000, "Plafond trop élevé.");

/** Corps de `POST .../centre/lancer`. Le client ne peut demander que `MANUEL` ou `RELANCE` (jamais `AUTO`). */
export const lancerBodySchema = z
  .object({
    actionId,
    siteIds,
    maxCostUsd: montant.optional(),
    declencheur: z.enum(CENTRE_DECLENCHEURS_CLIENT, { error: "Déclencheur invalide." }).optional(),
  })
  .strict();
export type LancerBody = z.infer<typeof lancerBodySchema>;

/** Paramètres de `GET .../centre/devis`. */
export const devisQuerySchema = z.object({ actionId, siteId }).strict();

/** `?siteIds=a,b,c` de `GET .../centre/etat` (absent ou vide = tous les sites). */
export const etatQuerySchema = z
  .object({
    siteIds: z
      .string()
      .optional()
      .transform((v) =>
        v
          ? v
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      )
      .pipe(z.array(siteId).max(CENTRE_MAX_SITES, `${CENTRE_MAX_SITES} sites au plus.`).optional()),
  })
  .strict();

/** Corps de `PUT .../centre/regles` : `siteId` nul = règle pour tous les sites. */
export const regleBodySchema = z
  .object({
    siteId: siteId.nullable(),
    actionId,
    active: z.boolean({ error: "« active » doit être vrai ou faux." }),
    intervalleHeures: z.number({ error: "L'intervalle doit être un nombre d'heures." }).int("L'intervalle doit être un nombre entier d'heures.").min(1, "Au moins 1 heure.").max(8760, "Un an au plus."),
    maxCostUsd: montant.nullable().optional(),
    relanceAuto: z.boolean({ error: "« relanceAuto » doit être vrai ou faux." }),
    maxRelances: z.number({ error: "Le nombre de relances doit être un nombre." }).int().min(0, "0 au minimum.").max(5, "5 relances au plus."),
  })
  .strict();
export type RegleBody = z.infer<typeof regleBodySchema>;

/** Paramètres de `GET .../centre/journal`. */
export const journalQuerySchema = z
  .object({
    siteId: siteId.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

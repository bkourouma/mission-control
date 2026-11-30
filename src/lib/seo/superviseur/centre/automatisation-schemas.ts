import { z } from "zod";
import { CENTRE_ACTION_IDS } from "./types";

/** Paramètres de `DELETE .../centre/regles` : `siteId` absent, vide ou `*` = règle globale de l'action. */
export const regleSuppressionQuerySchema = z
  .object({
    siteId: z
      .string()
      .trim()
      .max(200)
      .optional()
      .transform((v) => (v === undefined || v === "" || v === "*" ? null : v)),
    actionId: z.enum(CENTRE_ACTION_IDS, { error: "Action inconnue." }),
  })
  .strict();

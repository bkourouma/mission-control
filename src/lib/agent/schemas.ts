import { z } from "zod";
import { cardCreateSchema, cardPatchSchema } from "@/lib/schemas";

/**
 * Schémas propres à l'API agent : ceux du Kanban, durcis.
 * - Échéance : AAAA-MM-JJ uniquement (une date réelle), avec un message clair pour l'agent.
 * - Création : pas de lien vers un email (`emailId` est ignoré).
 * - Modification : au moins un champ.
 */

const DUE = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;
const dueMessage = "Échéance invalide : format AAAA-MM-JJ attendu (ex. 2026-10-15), ou null pour la retirer.";

/** « 2026-10-15 » (ou ISO complet : seule la date est gardée) → minuit UTC, comme le formulaire de l'interface. */
export const agentDueDate = z
  .string({ error: dueMessage })
  .regex(DUE, dueMessage)
  .transform((s, ctx) => {
    const day = s.slice(0, 10);
    const d = new Date(`${day}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) {
      ctx.addIssue({ code: "custom", message: dueMessage });
      return z.NEVER;
    }
    return d;
  })
  .nullable();

export const agentCardCreateSchema = cardCreateSchema.omit({ emailId: true }).extend({ dueDate: agentDueDate.optional() });

export const agentCardPatchSchema = cardPatchSchema
  .extend({ dueDate: agentDueDate.optional() })
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "Aucun champ à modifier (title, description, status, priority, blocker, dueDate)." });

import { z } from "zod";
import { HttpError } from "@/lib/http";
import { alertListQuerySchema } from "./types";

/**
 * Paramètres d'URL de la liste des alertes (GET /api/seo/[siteId]/alertes), utilisés par l'écran :
 *  - `status`   : OPEN | SEEN | RESOLVED ;
 *  - `kind`     : type d'alerte (page_error, position_drop, … custom, digest) ;
 *  - `severity` : info | warning | critical ;
 *  - `from`, `to` : période AAAA-MM-JJ (jours UTC inclus), appliquée à la dernière constatation (`lastSeenAt`) ;
 *  - `includeDisabled` : true | false | 1 | 0 (défaut false : exclut les types désactivés dans les réglages du site) ;
 *  - `page`     : numéro de page, à partir de 1 (défaut 1) ;
 *  - `limit`    : taille de page, 1 à 200 (défaut 50).
 * Un paramètre absent ou vide ne filtre pas ; un paramètre inconnu ou répété est refusé (400).
 */

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La date doit être au format AAAA-MM-JJ.")
  .refine((s) => {
    const t = Date.parse(`${s}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
  }, "Date inexistante.");

const boolFlag = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"], { error: "Booléen attendu (true ou false)." })])
  .transform((v) => (typeof v === "boolean" ? v : v === "true" || v === "1"));

export const alertListRouteQuerySchema = alertListQuerySchema
  .extend({
    page: z.coerce.number().int("Entier attendu.").min(1, "La page commence à 1.").default(1),
    from: day.optional(),
    to: day.optional(),
    includeDisabled: boolFlag.optional(),
    limit: z.coerce.number().int("Entier attendu.").min(1, "Au moins 1.").max(200, "200 au plus.").default(50),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "La date de début doit précéder la date de fin.", path: ["from"] });
export type AlertListRouteQuery = z.infer<typeof alertListRouteQuerySchema>;

/** Lit les paramètres d'URL et les valide ; paramètre inconnu, répété ou valeur invalide = 400 en français. */
export function parseAlertListQuery(params: URLSearchParams): AlertListRouteQuery {
  const raw: Record<string, string> = {};
  for (const [key, value] of params) {
    if (key in raw) throw new HttpError(400, `Le paramètre « ${key} » est répété.`);
    raw[key] = value.trim();
  }
  const known = new Set(Object.keys(alertListRouteQuerySchema.shape));
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) throw new HttpError(400, `Paramètre inconnu : « ${key} ».`);
    if (raw[key] === "") delete raw[key];
  }
  const parsed = alertListRouteQuerySchema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Paramètres invalides.");
  return parsed.data;
}

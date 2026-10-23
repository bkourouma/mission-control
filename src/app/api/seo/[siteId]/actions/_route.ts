/**
 * Aides communes des routes `/api/seo/[siteId]/actions/**` : plafond du corps, validation avec messages français.
 */
import type { z } from "zod";
import { HttpError, notFound } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { CodedHttpError } from "@/lib/seo/keywords-research/route-helpers";

/** Plafond du corps d'une requête d'écriture, en octets. */
export const ACTIONS_BODY_MAX_BYTES = 64 * 1024;

const ENGLISH_DEFAULT = /^(Invalid|Unrecognized|Too |Expected|Required|Number|String|Input)/;

/** Valide une donnée ; l'échec donne une 400 dont le message est en français (les messages du contrat sont déjà français). */
export function parseFr<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue?.path.length ? ` (« ${issue.path.join(".")} »)` : "";
  let message = issue?.message ?? "Données invalides.";
  if (issue?.code === "unrecognized_keys") {
    message = `Champ inconnu : « ${issue.keys.join(" », « ")} ».`;
  } else if (ENGLISH_DEFAULT.test(message)) {
    message = issue?.code === "invalid_type" ? `Valeur absente ou d'un type incorrect${where}.` : `Valeur invalide${where}.`;
  }
  throw new HttpError(400, message);
}

/** Lit le corps JSON (64 Kio au plus) et le valide. */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.output<S>> {
  return parseFr(schema, await readBoundedJson(req, { maxBytes: ACTIONS_BODY_MAX_BYTES }));
}

export interface ActionsSite {
  id: string;
  name: string;
  domain: string;
  archivedAt: Date | null;
}

/**
 * Site de la route : 404 s'il n'existe pas ; `write: true` (écriture) le refuse en 409 s'il est archivé, avec un message propre au
 * plan d'actions. Toute lecture ou écriture filtre ensuite ses requêtes sur `site.id` (isolation par site).
 */
export async function loadActionsSite(siteId: string, opts: { write?: boolean } = {}): Promise<ActionsSite> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (opts.write && site.archivedAt) {
    throw new CodedHttpError(409, "Ce site est archivé : désarchivez-le pour modifier son plan d'actions.", "site_archived");
  }
  return site;
}

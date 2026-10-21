/**
 * Validation des entrées des routes Labs de l'écran Concurrents (F12) : vue d'un domaine et écart de mots-clés.
 * Les messages sont en français (ils sont renvoyés tels quels en 400 par `apiHandler`).
 */
import { z } from "zod";
import { DEFAULT_GAP_LIMIT, GAP_LIMITS, MAX_GAP_DOMAINS, type DomainViewRequest, type GapRequest } from "./competitors-types";
import { normalizeDomain } from "./sites-schemas";

export const DOMAIN_ERROR = "Le domaine est invalide (ex. exemple.com).";
const DOMAIN_REQUIRED = "Indiquez le domaine à analyser (ex. exemple.com).";
const LIMIT_ERROR = `Le nombre de mots-clés doit valoir ${GAP_LIMITS.join(", ")}.`;
const MAX_COMPETITORS = MAX_GAP_DOMAINS - 1;

/** Domaine saisi (« https://www.Exemple.com/ ») → forme hôte normalisée ; invalide → message d'erreur. */
const domainField = (requiredMessage: string = DOMAIN_ERROR) =>
  z
    .string({ error: requiredMessage })
    .transform((value, ctx) => {
      const domain = normalizeDomain(value);
      if (!domain) {
        ctx.addIssue({ code: "custom", message: value.trim() ? DOMAIN_ERROR : requiredMessage });
        return z.NEVER;
      }
      return domain;
    });

/** Booléen facultatif : accepte aussi « 1 », « true » (paramètres d'URL). */
const flag = z.preprocess((v) => (v === "1" || v === "true" ? true : v === "0" || v === "false" || v === "" ? false : v), z.boolean({ error: "« actualiser » doit être vrai ou faux." }).optional());

export const domainViewSchema = z.object({
  domaine: domainField(DOMAIN_REQUIRED),
  actualiser: flag,
});

/** Liste de concurrents : tableau, ou texte séparé par des virgules (paramètre d'URL). */
const competitorList = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v),
  z.array(domainField(), { error: `Indiquez 1 à ${MAX_COMPETITORS} concurrents (ex. concurrent.com).` }),
);

const limitField = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v === "" || v === undefined ? DEFAULT_GAP_LIMIT : v),
  z
    .number({ error: LIMIT_ERROR })
    .refine((n) => (GAP_LIMITS as readonly number[]).includes(n), LIMIT_ERROR),
);

/** Schéma de l'écart pour un site donné (les concurrents doivent différer du domaine du site). */
export function gapRequestSchema(siteDomain: string) {
  const site = normalizeDomain(siteDomain) ?? siteDomain.trim().toLowerCase();
  return z
    .object({ concurrents: competitorList, limite: limitField, actualiser: flag })
    .superRefine((v, ctx) => {
      if (v.concurrents.length < 1 || v.concurrents.length > MAX_COMPETITORS) {
        ctx.addIssue({ code: "custom", path: ["concurrents"], message: `Indiquez 1 à ${MAX_COMPETITORS} concurrents pour l'écart de mots-clés.` });
        return;
      }
      if (new Set(v.concurrents).size !== v.concurrents.length) {
        ctx.addIssue({ code: "custom", path: ["concurrents"], message: "Chaque concurrent ne peut être indiqué qu'une fois." });
      }
      if (v.concurrents.includes(site)) {
        ctx.addIssue({ code: "custom", path: ["concurrents"], message: "Le site lui-même ne peut pas être son propre concurrent : retirez-le de la liste." });
      }
    })
    .transform((v): GapRequest => ({ concurrents: v.concurrents, limite: v.limite, ...(v.actualiser ? { actualiser: true } : {}) }));
}

/** Corps de POST (objet JSON) ou paramètres de GET déjà convertis en objet ; lève ZodError (400). */
export function parseGapRequest(input: unknown, siteDomain: string): GapRequest {
  return gapRequestSchema(siteDomain).parse(input ?? {});
}

export function parseDomainViewRequest(input: unknown): DomainViewRequest & { domaine: string } {
  const v = domainViewSchema.parse(input ?? {});
  return { domaine: v.domaine, ...(v.actualiser ? { actualiser: true } : {}) };
}

/** Paramètres d'URL → objet (`?concurrents=a.com,b.com&limite=500`). */
export function gapParamsFromSearch(params: URLSearchParams): Record<string, string | undefined> {
  return { concurrents: params.get("concurrents") ?? undefined, limite: params.get("limite") ?? undefined };
}

export function domainParamsFromSearch(params: URLSearchParams): Record<string, string | undefined> {
  return { domaine: params.get("domaine") ?? undefined };
}

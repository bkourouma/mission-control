/**
 * Aides communes des routes `/api/seo/[siteId]/redaction/**` et des réglages de l'IA :
 * enveloppe d'erreurs (client IA, DataForSEO, garde de lecture), site chargé avec isolation, corps borné et validé.
 */
import type { ZodType } from "zod";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { prisma } from "@/lib/db";
import { HttpError, apiHandler, notFound } from "@/lib/http";
import { AiSettingsError, getAiSpend } from "@/lib/seo/ai/spend";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { aiHttpError } from "./ai-port";

/** Corps d'un document, d'une version ou d'une page lue : 2 Mio (le contenu HTML va jusqu'à 500 000 caractères). */
export const WRITING_BODY_MAX_BYTES = 2 * 1024 * 1024;
/** Corps des petites requêtes (fiche, commande, titres, réglages) : 256 Kio. */
export const SMALL_BODY_MAX_BYTES = 256 * 1024;

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/** Réponse JSON sans cache. */
export const json = (data: unknown, status = 200): Response => Response.json(data, { status, headers: NO_STORE_HEADERS });

/** Traduit les erreurs connues des services appelés en `HttpError` (messages français, sans secret). */
export function toHttpError(err: unknown): HttpError | null {
  if (err instanceof HttpError) return err;
  const ai = aiHttpError(err);
  if (ai) return ai;
  if (err instanceof AiSettingsError) return new HttpError(400, err.message);
  if (err instanceof DataForSeoCapReachedError) return new HttpError(402, err.message);
  if (err instanceof DataForSeoNotConfiguredError) return new HttpError(503, err.message);
  if (err instanceof DataForSeoApiError) {
    const status = err.code === "balance" ? 402 : err.code === "rate_limit" ? 429 : err.code === "invalid_param" ? 400 : 502;
    return new HttpError(status, err.message);
  }
  if (err instanceof FetchGuardError) {
    return new HttpError(err.code === "BAD_URL" || err.code === "OUT_OF_SCOPE" ? 400 : 502, err.message);
  }
  return null;
}

/** Comme `apiHandler`, avec la traduction des erreurs du client IA, de DataForSEO et de la garde de lecture. */
export function writingHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      const http = toHttpError(err);
      if (http) throw http;
      throw err;
    }
  });
}

export interface WritingSite {
  id: string;
  name: string;
  domain: string;
  scope: string;
  scopeValue: string;
  country: string;
  language: string;
  archivedAt: Date | null;
}

/** Site du chemin d'URL ; 404 « Site introuvable. » s'il n'existe pas. */
export async function loadSite(siteId: string): Promise<WritingSite> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, scope: true, scopeValue: true, country: true, language: true, archivedAt: true },
  });
  if (!site) throw notFound("Site");
  return site;
}

/** Les actions payantes (IA, SERP) sont refusées sur un site archivé (409). */
export function assertSiteActive(site: Pick<WritingSite, "archivedAt">): void {
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : cette action payante n'est plus possible.");
}

/** Lit le corps JSON (borné) et le valide avec zod (ZodError : 400 avec le premier message). */
export async function readBody<T>(req: Request, schema: ZodType<T>, opts: { maxBytes?: number; allowEmpty?: boolean } = {}): Promise<T> {
  const raw = await readBoundedJson(req, { maxBytes: opts.maxBytes ?? SMALL_BODY_MAX_BYTES, allowEmpty: opts.allowEmpty });
  return schema.parse(raw);
}

/**
 * Refuse l'action (402 JSON) quand le plafond mensuel d'IA est déjà atteint. À appeler AVANT d'ouvrir un flux : une fois le flux
 * ouvert, l'écran ne peut plus recevoir qu'un événement `error`. Le client IA refait un contrôle plus fin (coût maximal de l'appel).
 */
export async function assertAiBudget(): Promise<void> {
  const spend = await getAiSpend();
  if (spend.level === "reached" || spend.remainingUsd <= 0) {
    throw new HttpError(
      402,
      `Le plafond mensuel d'IA est atteint (${spend.spentUsd.toFixed(2)} $ dépensés en ${spend.month} sur un plafond de ${spend.capUsd.toFixed(2)} $). Relevez le plafond dans Paramètres › IA ou attendez le mois suivant.`,
    );
  }
}

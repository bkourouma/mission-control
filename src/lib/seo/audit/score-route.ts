/**
 * Aides communes des routes de lecture de l'audit (lot 2) : réponse JSON sans cache, lecture des paramètres d'URL
 * et résolution de « l'audit lisible » d'un site.
 *
 * Audit lisible : par défaut le dernier audit SUCCESS non purgé du site (nul s'il n'y en a pas). Un `audit` explicite
 * d'un autre site (ou inconnu) donne 404 ; un audit non terminé ou purgé donne 409. Site inconnu : 404.
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { BODY_MAX_CHARS } from "./page-query";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Réponse JSON sans cache (les dates sortent en ISO). */
export const jsonNoStore = (data: unknown, status = 200): Response => Response.json(data, { status, headers: NO_STORE });

export async function assertSite(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

export type ReadableAudit = { id: string };

/** Audit à lire pour ce site ; nul si le site n'a aucun audit lisible et qu'aucun `auditId` n'est demandé. */
export async function resolveReadableAudit(siteId: string, auditId?: string): Promise<ReadableAudit | null> {
  await assertSite(siteId);
  const select = { id: true, siteId: true, status: true, detailsPurgedAt: true } as const;
  const row = auditId
    ? await prisma.siteAudit.findUnique({ where: { id: auditId }, select })
    : await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS", detailsPurgedAt: null }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select });
  if (!row) {
    if (auditId) throw notFound("Audit");
    return null;
  }
  if (row.siteId !== siteId) throw notFound("Audit");
  if (row.status !== "SUCCESS") throw new HttpError(409, "Cet audit n'est pas terminé : ses résultats ne sont pas encore disponibles.");
  if (row.detailsPurgedAt) throw new HttpError(409, "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont).");
  return { id: row.id };
}

/** Texte d'un paramètre d'URL ; vide ou absent = undefined. */
export function textParam(sp: URLSearchParams, name: string): string | undefined {
  const v = sp.get(name)?.trim();
  return v ? v : undefined;
}

/** Entier d'un paramètre d'URL (borné) ; absent = undefined ; invalide = 400 en français. */
export function intParam(sp: URLSearchParams, name: string, bounds: { min?: number; max?: number } = {}): number | undefined {
  const raw = textParam(sp, name);
  if (raw === undefined) return undefined;
  const n = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n)) throw new HttpError(400, `Le paramètre « ${name} » doit être un nombre entier.`);
  if (bounds.min !== undefined && n < bounds.min) throw new HttpError(400, `Le paramètre « ${name} » doit valoir ${bounds.min} au moins.`);
  if (bounds.max !== undefined && n > bounds.max) throw new HttpError(400, `Le paramètre « ${name} » doit valoir ${bounds.max} au plus.`);
  return n;
}

/** Valeur d'un paramètre d'URL parmi une liste ; absent = undefined ; autre = 400 en français. */
export function enumParam<T extends string>(sp: URLSearchParams, name: string, values: readonly T[]): T | undefined {
  const raw = textParam(sp, name);
  if (raw === undefined) return undefined;
  const found = values.find((v) => v === raw);
  if (found === undefined) throw new HttpError(400, `Le paramètre « ${name} » doit valoir ${values.join(", ")}.`);
  return found;
}

/** Paramètre obligatoire ; absent = 400 en français. */
export function requiredParam(sp: URLSearchParams, name: string): string {
  const v = textParam(sp, name);
  if (v === undefined) throw new HttpError(400, `Le paramètre « ${name} » est obligatoire.`);
  return v;
}

/** Paramètre obligatoire parmi une liste (absent ou autre = 400). */
export function requiredEnumParam<T extends string>(sp: URLSearchParams, name: string, values: readonly T[]): T {
  const v = enumParam(sp, name, values);
  if (v === undefined) throw new HttpError(400, `Le paramètre « ${name} » est obligatoire (${values.join(", ")}).`);
  return v;
}

const BODY_TOO_BIG = `Le corps de la requête est trop volumineux (${BODY_MAX_CHARS} caractères au plus).`;

/** Lit un corps JSON borné à BODY_MAX_CHARS caractères (400 en français au-delà ; 400 aussi si le JSON est invalide). */
export async function readBoundedJson(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > BODY_MAX_CHARS * 4) throw new HttpError(400, BODY_TOO_BIG);
  let text: string;
  try {
    text = await req.text();
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
  if (text.length > BODY_MAX_CHARS) throw new HttpError(400, BODY_TOO_BIG);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }
}

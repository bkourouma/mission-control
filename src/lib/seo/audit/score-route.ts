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

/** Plafond d'un corps de requête, en OCTETS (même valeur numérique que BODY_MAX_CHARS). */
export const BODY_MAX_BYTES = BODY_MAX_CHARS;
/** Plafond du corps des réglages (liste d'adresses jusqu'à 10 000 entrées) : 2 Mio. */
export const SETTINGS_BODY_MAX_BYTES = 2 * 1024 * 1024;
const bodyTooBig = (max: number): string => `Le corps de la requête est trop volumineux (${max} octets au plus).`;
const BODY_INVALID = "Corps de requête JSON invalide.";

/**
 * Lit le corps en flux avec un plafond d'octets (`maxBytes`, BODY_MAX_BYTES par défaut) : dès que le total le dépasse, la lecture est annulée et
 * la requête refusée (400), sans jamais garder le corps entier en mémoire, même sans content-length (transfert par
 * morceaux) ou avec un content-length trompeur.
 */
export async function readBoundedText(req: Request, opts: { maxBytes?: number } = {}): Promise<string> {
  const maxBytes = opts.maxBytes ?? BODY_MAX_BYTES;
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await req.body?.cancel().catch(() => undefined);
    throw new HttpError(400, bodyTooBig(maxBytes));
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new HttpError(400, bodyTooBig(maxBytes));
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, BODY_INVALID);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * Lit un corps JSON borné à BODY_MAX_BYTES octets (400 en français au-delà ; 400 aussi si le JSON est invalide ou vide,
 * sauf avec `allowEmpty` : un corps vide donne alors `{}`).
 */
export async function readBoundedJson(req: Request, opts: { allowEmpty?: boolean; maxBytes?: number } = {}): Promise<unknown> {
  const text = await readBoundedText(req, { maxBytes: opts.maxBytes });
  if (opts.allowEmpty && text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, BODY_INVALID);
  }
}

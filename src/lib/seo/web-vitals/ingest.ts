/**
 * Traitement d'un envoi du script public/mc-vitals.js sur le point d'entrée PUBLIC POST /api/ingest/web-vitals/[key]
 * (aucune session : appelé par les navigateurs des visiteurs des sites suivis).
 *
 * Toutes les réponses sont SANS CORPS (rien à divulguer) :
 *   204 accepté · 404 clé de format invalide, inconnue, révoquée ou site archivé (même réponse, aucun indice) ·
 *   413 corps trop gros · 415 type de contenu autre que text/plain ou application/json · 400 corps invalide ·
 *   429 débit dépassé · 500 erreur interne (journal serveur : nom technique de l'erreur seulement).
 * Ordre des contrôles, du moins cher au plus cher : format de la clé, débit global (sauf clé déjà connue en cache), clé (cache puis base, débit des lectures),
 * débit du site, type de contenu, lecture BORNÉE du flux (pas seulement Content-Length), validation stricte, écriture.
 * Aucune donnée personnelle n'est lue, stockée ni journalisée : ni adresse IP, ni agent utilisateur, ni cookie, ni Referer.
 */
import { prisma } from "@/lib/db";
import { isWebVitalsKeyFormat, parseVitalsBeacon, WEB_VITALS_MAX_BODY_BYTES } from "./payload";
import { allowGlobal, allowLookup, allowSite, cachedKey, rememberKey } from "./rate-limit";
import { recordVitalsBeacon } from "./store";

/**
 * En-têtes CORS limités au nécessaire : `sendBeacon` avec un Blob text/plain est une requête « simple » (pas de pré-vol) ;
 * OPTIONS n'est là que pour un client qui en enverrait un. Pas de `Allow-Credentials` : aucun cookie n'est attendu ni lu.
 */
export const WEB_VITALS_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
} as const;

/** Réponse sans corps. */
export const emptyResponse = (status: number): Response =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });

export const preflightResponse = (): Response => new Response(null, { status: 204, headers: { "Cache-Control": "no-store", ...WEB_VITALS_CORS_HEADERS } });

const ACCEPTED_TYPES = ["text/plain", "application/json"];

function acceptedContentType(header: string | null): boolean {
  if (!header) return false;
  const type = header.split(";")[0]?.trim().toLowerCase();
  return !!type && ACCEPTED_TYPES.includes(type);
}

/** Lit au plus `maxBytes` octets du flux ; s'arrête dès le dépassement (corps sans Content-Length ou Content-Length trompeur). */
export async function readBoundedBody(req: Request, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413 }> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await req.body?.cancel().catch(() => undefined);
    return { ok: false, status: 413 };
  }
  if (!req.body) return { ok: false, status: 400 };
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
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
    const all = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.byteLength;
    }
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(all) };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** Site de la clé (null : refusée) ou "limited" si le plafond de lectures en base est atteint. */
async function resolveKey(key: string, now: number): Promise<string | null | "limited"> {
  const cached = cachedKey(key, now);
  if (cached.hit) return cached.siteId;
  if (!allowLookup(now)) return "limited";
  const site = await prisma.site.findUnique({ where: { webVitalsKey: key }, select: { id: true, archivedAt: true } });
  const siteId = site && !site.archivedAt ? site.id : null;
  rememberKey(key, siteId, now);
  return siteId;
}

/** Traite un envoi et rend le statut HTTP (toujours sans corps). Ne jette pas. */
export async function handleVitalsBeacon(req: Request, rawKey: unknown, now: Date = new Date()): Promise<number> {
  try {
    if (!isWebVitalsKeyFormat(rawKey)) return 404;
    const t = now.getTime();
    // Une clé déjà connue (cache positif) ne débite PAS le seau global : une inondation de clés inventées ne doit pas faire
    // refuser les mesures légitimes. Le seau du site la borne toujours. Clé inconnue ou refusée : le seau global s'applique.
    const cached = cachedKey(rawKey, t);
    let siteId: string | null | "limited";
    if (cached.hit && cached.siteId) {
      siteId = cached.siteId;
    } else {
      if (!allowGlobal(t)) return 429;
      siteId = await resolveKey(rawKey, t);
    }
    if (siteId === "limited") return 429;
    if (!siteId) return 404;
    if (!allowSite(siteId, t)) return 429;
    if (!acceptedContentType(req.headers.get("content-type"))) return 415;
    const body = await readBoundedBody(req, WEB_VITALS_MAX_BODY_BYTES);
    if (!body.ok) return body.status;
    const beacon = parseVitalsBeacon(body.text);
    if (!beacon) return 400;
    await recordVitalsBeacon(siteId, beacon, now);
    return 204;
  } catch (err) {
    // Nom technique seulement : jamais le corps, la clé, ni rien qui vienne du visiteur.
    console.error("[web-vitals] échec d'enregistrement :", (err as { code?: string; name?: string } | null)?.code ?? (err as Error | null)?.name ?? "inconnu");
    return 500;
  }
}

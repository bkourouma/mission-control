import { apiHandler, HttpError } from "@/lib/http";
import { enqueueAudit, listAudits } from "@/lib/seo/audit/job-queue";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** `?limite=` : entier de 1 à 200 (50 par défaut). */
function parseLimit(raw: string | null): number {
  if (raw === null) return DEFAULT_LIMIT;
  const n = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new HttpError(400, `La limite doit être un nombre entier de 1 à ${MAX_LIMIT}.`);
  return n;
}

/** Audits du site, du plus récent au plus ancien : `{ runs }`. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/runs">) => {
  const { siteId } = await ctx.params;
  const limit = parseLimit(new URL(req.url).searchParams.get("limite"));
  const runs = await listAudits(siteId, { limit });
  return Response.json({ runs }, { headers: NO_STORE });
});

/**
 * Lance un audit manuel. Le corps de la requête est ignoré (aucun paramètre n'est lu) : les réglages du site font foi.
 * 201 avec `{ run }` ; refus 404 (site inconnu), 409 (site archivé ou audit déjà actif), 400 (Chromium absent).
 */
export const POST = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/runs">) => {
  const { siteId } = await ctx.params;
  const result = await enqueueAudit(siteId, "MANUAL");
  if (!result.ok) {
    // Refus avec code stable (409) : l'écran se fie au code, pas au texte français.
    if (result.code) return Response.json({ error: result.message, code: result.code }, { status: result.status, headers: NO_STORE });
    throw new HttpError(result.status, result.message);
  }
  return Response.json({ run: result.audit }, { status: 201, headers: NO_STORE });
});

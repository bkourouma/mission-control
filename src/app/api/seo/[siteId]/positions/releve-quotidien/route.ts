import { apiHandler, HttpError, notFound } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { DailyConfirmationError, getDailyStatus, updateDailySettings } from "@/lib/seo/rank-daily/service";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

type Ctx = { params: Promise<{ siteId: string }> };

/** Statut du relevé quotidien optionnel : réglages, devis (avec ses lignes), dépense du mois, état. Lecture seule : ne crée aucune ligne. */
export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return Response.json({ status: await getDailyStatus(siteId) }, { headers: NO_STORE });
});

/**
 * Modifie l'option. Corps strict et PARTIEL : { enabled, monthlyCapUsd, confirmedQuoteUsd }. Activer ou relever le plafond exige
 * `confirmedQuoteUsd` = devis courant ; sinon 409 `{ error, code, quote }` (le devis ACTUEL à réafficher). Désactiver et baisser
 * le plafond sont libres. Site archivé : seule la désactivation est acceptée (409 sinon).
 */
export const PUT = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES });
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  const onlyDisabling = typeof body === "object" && body !== null && (body as { enabled?: unknown }).enabled === false;
  if (site.archivedAt && !onlyDisabling) throw new HttpError(409, "Ce site est archivé : le relevé quotidien ne peut plus être modifié (seule la désactivation reste possible).");
  try {
    return Response.json({ status: await updateDailySettings(siteId, body) }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof DailyConfirmationError) {
      return Response.json({ error: err.message, code: err.code, quote: err.quote }, { status: 409, headers: NO_STORE });
    }
    throw err;
  }
});

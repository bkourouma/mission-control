import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { AI_REFERRAL_PERIODS, linkOf, readAiReferrals, syncAiReferrals, type AiReferralPeriod, type AiReferralsResponse } from "@/lib/seo/ai-referrals";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { VisibilityHttpError } from "@/lib/seo/ai-visibility/service";
import { json } from "@/lib/seo/writing/route-kit";
import { sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ siteId: string }> };

const DEFAULT_PERIOD: AiReferralPeriod = 28;
/** Jours relus par « Actualiser maintenant » (la synchronisation du worker en relit autant). */
const MANUAL_SYNC_DAYS = 3;

async function loadSite(siteId: string) {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  return site;
}

function periodOf(req: Request): AiReferralPeriod {
  const raw = new URL(req.url).searchParams.get("jours");
  if (raw === null || raw === "") return DEFAULT_PERIOD;
  const n = Number(raw);
  const found = AI_REFERRAL_PERIODS.find((p) => p === n);
  if (!found) throw new HttpError(400, "La période demandée n'existe pas : choisissez 7, 28 ou 90 jours.");
  return found;
}

/**
 * Visites venues des assistants d'IA : `{ link, data }` (`link` : not_configured | not_linked | linked). `?jours=7|28|90` (défaut 28).
 * Lecture seule : n'appelle pas Umami. Refus : 400 période inconnue, 404 site inconnu.
 */
export const GET = visibilityHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  const days = periodOf(req);
  const body: AiReferralsResponse = { link: linkOf(site.umamiWebsiteId, sharedClient()), data: await readAiReferrals(siteId, days) };
  return json(body);
});

/**
 * « Actualiser maintenant » : relit les derniers jours dans Umami (aucun coût). Refus : 404 site inconnu, 409 `site_archived`,
 * 409 `umami_not_configured` / `umami_not_linked`, 502 Umami en panne.
 */
export const POST = visibilityHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  if (site.archivedAt) throw new VisibilityHttpError(409, "Ce site est archivé : désarchivez-le pour actualiser ses visites.", "site_archived");
  const days = periodOf(req);
  const client = sharedClient();
  const sync = await syncAiReferrals(siteId, { days: MANUAL_SYNC_DAYS, client });
  if (sync.status === "not_configured") throw new VisibilityHttpError(409, "Umami n'est pas configuré sur le serveur.", "umami_not_configured");
  if (sync.status === "not_linked") throw new VisibilityHttpError(409, "Reliez ce site à Umami dans ses paramètres pour mesurer ces visites.", "umami_not_linked");
  if (sync.status === "error" && sync.daysSynced === 0) throw new HttpError(502, sync.error ?? "Umami n'a pas pu être lu pour le moment.");
  const body: AiReferralsResponse & { sync: typeof sync } = { link: "linked", data: await readAiReferrals(siteId, days), sync };
  return json(body);
});

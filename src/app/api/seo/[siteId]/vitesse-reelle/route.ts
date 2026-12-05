import { HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { DEFAULT_WEB_VITALS_PERIOD, WEB_VITALS_PERIOD_PARAM, WEB_VITALS_PERIODS, type WebVitalsPeriod } from "@/lib/seo/web-vitals/api-types";
import { getWebVitalsOverview, jsonNoStore, revokeWebVitalsKey, setWebVitalsKey, webVitalsHandler } from "@/lib/seo/web-vitals/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ siteId: string }> };

function parsePeriod(req: Request): WebVitalsPeriod {
  const raw = new URL(req.url).searchParams.get(WEB_VITALS_PERIOD_PARAM);
  if (raw === null || raw === "") return DEFAULT_WEB_VITALS_PERIOD;
  const period = WEB_VITALS_PERIODS.find((p) => String(p) === raw);
  if (!period) throw new HttpError(400, "Période invalide : choisissez 7, 28 ou 90 jours.");
  return period;
}

/** Écran « Vitesse réelle » : `WebVitalsOverviewDto` (site, état de la clé et balise, synthèse de la période `?jours=7|28|90`, limites). Refus : 400, 404. */
export const GET = webVitalsHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return jsonNoStore(await getWebVitalsOverview(siteId, parsePeriod(req)));
});

/**
 * Crée la clé (corps vide ou `{ "action": "create" }`, 201) ou la régénère (`{ "action": "regenerate" }`, 200 ; l'ancienne
 * balise cesse aussitôt d'envoyer) : `{ key: WebVitalsKeyStateDto }`. Refus : 400, 404, 409 `site_archived`, 409 `key_exists`.
 */
export const POST = webVitalsHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { allowEmpty: true, maxBytes: 1024 });
  const action = parseAction(body);
  const { state, created } = await setWebVitalsKey(siteId, action);
  return jsonNoStore({ key: state }, created ? 201 : 200);
});

/** Révoque la clé (mesure désactivée, mesures déjà reçues gardées) : `{ key: WebVitalsKeyStateDto }`. Refus : 404, 409 `site_archived`. */
export const DELETE = webVitalsHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return jsonNoStore({ key: await revokeWebVitalsKey(siteId) });
});

function parseAction(body: unknown): "create" | "regenerate" {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Corps de requête invalide.");
  const keys = Object.keys(body);
  if (keys.some((k) => k !== "action")) throw new HttpError(400, "Corps de requête invalide : seul « action » est accepté.");
  const action = (body as { action?: unknown }).action;
  if (action === undefined || action === "create") return "create";
  if (action === "regenerate") return "regenerate";
  throw new HttpError(400, "Action invalide : « create » ou « regenerate ».");
}

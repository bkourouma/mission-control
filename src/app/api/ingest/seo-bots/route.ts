import { requireIngestToken } from "@/lib/auth";
import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { BOT_INGEST_MAX_BYTES, ingestBotVisits } from "@/lib/seo/bots/ingest";

export const dynamic = "force-dynamic";

/**
 * Passages des robots (tous robots) : lots d'entrées `{ day, userAgent, path, status, hits }` envoyés par
 * `scripts/ship-bot-logs.mjs`. Protégé par le jeton d'ingestion. Le classement du robot se fait ici.
 * Renvoyer un lot deux fois double ses compteurs (pas de reçu).
 */
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  if (Number(req.headers.get("content-length")) > BOT_INGEST_MAX_BYTES) throw new HttpError(413, "Lot de journaux trop volumineux.");
  const body = await readBoundedJson(req, { maxBytes: BOT_INGEST_MAX_BYTES });
  return Response.json(await ingestBotVisits(body), { headers: { "Cache-Control": "no-store" } });
});

import { requireIngestToken } from "@/lib/auth";
import { recordSessionReport, sessionCursors } from "@/lib/claude-sessions";
import { apiHandler, readJson } from "@/lib/http";
import { sessionReportSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * Sessions Claude du PC  (Authorization: Bearer <INGEST_TOKEN>) — agent scripts/sync-claude-sessions.mjs
 *
 *  GET  → où en est le serveur de chaque session : {"cursors":{"<sessionId>":123456, …}}
 *         (l'agent reprend la lecture de chaque transcript à cet octet)
 *  POST → {"host":"PC-BABA","sessions":[{"sessionId":"…","cwd":"D:\\APP\\x","repo":"bkourouma/x","title":"…","branch":"main",
 *           "entrypoint":"claude-desktop","model":"claude-sonnet-5-5","live":true,
 *           "startedAt":"…","lastActivityAt":"…","fromCursor":0,"cursor":5321,
 *           "events":[{"kind":"tool_use","tool":"Edit","title":"Edit src/a.ts","isError":false,"at":"…"}]}]}
 *         → {"ok":true,"cursors":{"<sessionId>":5321}}
 *
 *  - Les événements sont déjà réduits par l'agent (titres d'outils, texte des messages) ; les secrets courants sont
 *    masqués une seconde fois ici. 200 événements au plus par session et par envoi, 40 sessions par rapport.
 *  - Les événements ne sont pris que s'ils partent de `fromCursor` = l'octet où en est le serveur : un envoi rejoué est
 *    ignoré, sans doublon. La réponse donne toujours l'octet du serveur : l'agent s'y aligne.
 *  - Un rapport sans `events` est un simple battement de cœur (état « ouverte / fermée »).
 */
export const GET = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  return Response.json({ cursors: await sessionCursors() });
});

export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  const cursors = await recordSessionReport(sessionReportSchema.parse(await readJson(req)));
  return Response.json({ ok: true, cursors });
});

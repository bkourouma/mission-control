import { acknowledgeOutbox, listOutbox } from "@/lib/alerts/outbox";
import { requireIngestToken } from "@/lib/auth";
import { apiHandler, readJson } from "@/lib/http";
import { outboxAckSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * File d'envoi WhatsApp d'OpenClaw  (Authorization: Bearer <INGEST_TOKEN>) — voir WHATSAPP_PROVIDER=openclaw.
 *
 *  GET  → au plus 10 messages à envoyer, les plus anciens d'abord : {"messages":[{"id":"…","to":"+224…","text":"…"}]}
 *  POST → accusé de réception, un message à la fois :
 *         {"id":"…","ok":true}                      envoyé : le message sort de la file
 *         {"id":"…","ok":false,"error":"timeout"}   échec : il reste en attente (tentative comptée) ;
 *                                                   abandonné après 5 échecs
 *         réponse {"ok":true} ; id inconnu → 404.
 */
export const GET = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  return Response.json({ messages: await listOutbox() });
});

export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  await acknowledgeOutbox(outboxAckSchema.parse(await readJson(req)));
  return Response.json({ ok: true });
});

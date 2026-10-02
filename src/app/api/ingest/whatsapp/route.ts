import { requireIngestToken } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiHandler, readJson } from "@/lib/http";
import { whatsappIngestSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * Webhook entrant WhatsApp / passerelle (Evolution API, Baileys, Twilio…)  (Authorization: Bearer <INGEST_TOKEN>)
 *   {"contact":"Assistant","body":"Sauvegarde terminée","isAlert":true,"direction":"INBOUND","externalId":"wamid.XYZ"}
 * Avec un externalId, un renvoi du même message n'est pas dupliqué.
 */
export const POST = apiHandler(async (req: Request) => {
  requireIngestToken(req);
  const { externalId, receivedAt, ...rest } = whatsappIngestSchema.parse(await readJson(req));
  // Un message SORTANT qui arrive ici est un simple journal : il ne doit jamais entrer dans la file d'envoi (/api/ingest/outbox).
  const data = { ...rest, ...(rest.direction === "OUTBOUND" ? { handled: true } : {}), receivedAt: receivedAt ?? new Date() };
  const msg = externalId
    ? await prisma.whatsAppMessage.upsert({ where: { externalId }, create: { externalId, ...data }, update: data })
    : await prisma.whatsAppMessage.create({ data });
  return Response.json({ ok: true, id: msg.id }, { status: 201 });
});

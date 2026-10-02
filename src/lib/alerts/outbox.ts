import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import type { OutboxAck } from "@/lib/schemas";

/**
 * File d'envoi WhatsApp pour OpenClaw (WHATSAPP_PROVIDER=openclaw). Le dashboard ne peut pas envoyer lui-même :
 * il dépose le message (WhatsAppMessage OUTBOUND, handled=false) et le script hôte le récupère
 * (GET /api/ingest/outbox), l'envoie par OpenClaw, puis l'acquitte (POST /api/ingest/outbox).
 */

/** Messages rendus par GET. */
export const OUTBOX_BATCH_SIZE = 10;
/** Après ce nombre d'échecs signalés, le message est abandonné (handled=true, l'erreur reste visible). */
export const OUTBOX_MAX_ATTEMPTS = 5;

export interface OutboxState {
  attempts: number;
  handled: boolean;
  lastError: string | null;
}

/**
 * Nouvel état d'un message après un accusé. PUR.
 *  - ok:true  → traité (la dernière erreur éventuelle est effacée) ;
 *  - ok:false → la tentative est comptée ; au bout de OUTBOX_MAX_ATTEMPTS échecs on abandonne.
 */
export function nextOutboxState(current: Pick<OutboxState, "attempts">, ack: Pick<OutboxAck, "ok"> & { error?: string }): OutboxState {
  if (ack.ok) return { attempts: current.attempts, handled: true, lastError: null };
  const attempts = current.attempts + 1;
  return { attempts, handled: attempts >= OUTBOX_MAX_ATTEMPTS, lastError: ack.error ?? "Échec non précisé." };
}

/** Met un message en file d'attente (numéro déjà normalisé « +chiffres »). Visible à l'accueil comme message d'alerte. */
export async function enqueueOutbox(to: string, text: string): Promise<string> {
  const msg = await prisma.whatsAppMessage.create({ data: { direction: "OUTBOUND", contact: to, body: text, isAlert: true, handled: false } });
  return msg.id;
}

/** Au plus OUTBOX_BATCH_SIZE messages en attente, les plus anciens d'abord. */
export async function listOutbox(): Promise<{ id: string; to: string; text: string }[]> {
  const rows = await prisma.whatsAppMessage.findMany({
    where: { direction: "OUTBOUND", handled: false },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: OUTBOX_BATCH_SIZE,
    select: { id: true, contact: true, body: true },
  });
  return rows.map((r) => ({ id: r.id, to: r.contact, text: r.body }));
}

/** Enregistre l'accusé du script hôte. Id inconnu (ou message entrant) → 404. Un message déjà traité n'est pas rouvert. */
export async function acknowledgeOutbox(ack: OutboxAck): Promise<void> {
  const msg = await prisma.whatsAppMessage.findUnique({ where: { id: ack.id } });
  if (!msg || msg.direction !== "OUTBOUND") throw notFound("Message");
  if (msg.handled) return;
  await prisma.whatsAppMessage.update({ where: { id: ack.id }, data: nextOutboxState(msg, ack) });
}

import QRCode from "qrcode";
import { buildIcs, formatEventWhen, GUEST_STATUS_LABEL } from "@/lib/crm/core";
import type { RsvpViewDto } from "@/lib/crm/dto";
import { eventTimezone, publicBaseUrl } from "@/lib/crm/events";
import type { z } from "zod";
import type { rsvpSchema } from "@/lib/crm/schemas";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";

/**
 * Réponse publique à une invitation : l'invité clique sur le lien personnel de son e-mail (/rsvp/<jeton>).
 * Ce fichier ne renvoie QUE ce qui concerne l'invité lui-même et l'événement — jamais les autres invités ni les données du CRM.
 */

const invalidLink = () => new HttpError(404, "Ce lien n'est pas valide. Vérifiez qu'il est complet, ou contactez l'organisateur.");

async function load(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw invalidLink();
  const guest = await prisma.eventGuest.findUnique({ where: { token }, include: { contact: true, event: { include: { product: true } } } });
  if (!guest) throw invalidLink();
  return guest;
}

/** Places déjà prises par les autres invités (confirmés et présents, accompagnants compris). */
async function seatsTaken(eventId: string, exceptGuestId: string): Promise<number> {
  const rows = await prisma.eventGuest.findMany({ where: { eventId, status: { in: ["ACCEPTED", "ATTENDED"] }, id: { not: exceptGuestId } }, select: { companions: true } });
  return rows.reduce((n, g) => n + 1 + g.companions, 0);
}

export async function getRsvpView(token: string): Promise<RsvpViewDto> {
  const g = await load(token);
  const e = g.event;
  const taken = e.capacity != null ? await seatsTaken(e.id, g.id) : 0;

  let qrCodeDataUrl: string | undefined;
  if (g.status === "ACCEPTED" || g.status === "ATTENDED") {
    try {
      // URL de pointage direct pour l'organisateur : /api/events/{eventId}/checkin?token={token}
      const checkinUrl = `${publicBaseUrl()}/api/events/${e.id}/checkin?token=${token}`;
      qrCodeDataUrl = await QRCode.toDataURL(checkinUrl, { margin: 1, width: 250 });
    } catch (err) {
      console.error("[rsvp] qr error", err);
    }
  }

  return {
    firstName: g.contact.firstName,
    lastName: g.contact.lastName,
    status: g.status,
    companions: g.companions,
    qrCodeDataUrl,
    event: {
      title: e.title,
      productName: e.product.name,
      tagline: e.product.tagline,
      description: e.description,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt?.toISOString() ?? null,
      venueName: e.venueName,
      venueAddress: e.venueAddress,
      city: e.city,
      when: formatEventWhen(e.startsAt, eventTimezone()),
    },
    closed: e.status === "DONE" || e.status === "CANCELLED" ? e.status : null,
    full: e.capacity != null && taken + 1 > e.capacity && g.status !== "ACCEPTED",
    optedOut: g.contact.optOutAt !== null,
  };
}

export async function respondRsvp(token: string, input: z.infer<typeof rsvpSchema>): Promise<RsvpViewDto> {
  const g = await load(token);
  const e = g.event;
  if (e.status === "CANCELLED") throw new HttpError(409, "Cet événement a été annulé.");
  if (e.status === "DONE") throw new HttpError(409, "Cet événement est terminé.");
  if (g.status === "ATTENDED" || g.status === "NO_SHOW") throw new HttpError(409, "Votre participation est déjà enregistrée.");

  const companions = input.response === "DECLINED" ? 0 : input.companions;
  await prisma.$transaction(async (tx) => {
    if (input.response === "ACCEPTED" && e.capacity != null) {
      const rows = await tx.eventGuest.findMany({ where: { eventId: e.id, status: { in: ["ACCEPTED", "ATTENDED"] }, id: { not: g.id } }, select: { companions: true } });
      const left = e.capacity - rows.reduce((n, r) => n + 1 + r.companions, 0);
      if (1 + companions > left) {
        throw new HttpError(409, left <= 0 ? "Désolé, il n'y a plus de place pour cet événement." : `Il ne reste que ${left} place${left > 1 ? "s" : ""} : réduisez le nombre d'accompagnants.`);
      }
    }
    await tx.eventGuest.update({ where: { id: g.id }, data: { status: input.response, companions, respondedAt: new Date(), invitedAt: g.invitedAt ?? new Date() } });
    await tx.contactActivity.create({
      data: {
        contactId: g.contactId,
        kind: "RSVP",
        summary: `${e.title} : ${GUEST_STATUS_LABEL[input.response].toLowerCase()}${companions ? ` (+${companions})` : ""} — via son lien`,
        eventId: e.id,
      },
    });
  });
  return getRsvpView(token);
}

/** « Ne plus recevoir d'invitations » : le prospect est désinscrit partout, et décline cet événement. */
export async function optOutByToken(token: string): Promise<void> {
  const g = await load(token);
  await prisma.$transaction(async (tx) => {
    if (!g.contact.optOutAt) {
      await tx.contact.update({ where: { id: g.contactId }, data: { optOutAt: new Date() } });
      await tx.contactActivity.create({ data: { contactId: g.contactId, kind: "NOTE", summary: "S'est désinscrit via le lien d'une invitation : ne reçoit plus d'invitations.", eventId: g.eventId } });
    }
    if (["TARGETED", "INVITED", "ACCEPTED", "MAYBE"].includes(g.status)) {
      await tx.eventGuest.update({ where: { id: g.id }, data: { status: "DECLINED", companions: 0, respondedAt: new Date() } });
    }
  });
}

export async function rsvpIcs(token: string): Promise<{ filename: string; ics: string }> {
  const g = await load(token);
  const e = g.event;
  const ics = buildIcs({
    uid: e.id,
    title: e.title,
    description: [e.product.name, e.product.tagline, e.description].filter(Boolean).join(" — "),
    location: [e.venueName, e.venueAddress, e.city].filter(Boolean).join(", "),
    start: e.startsAt,
    end: e.endsAt,
    url: `${publicBaseUrl()}/rsvp/${token}`,
  });
  return { filename: "evenement.ics", ics };
}

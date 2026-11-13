import {
  AUDIENCE_STATUSES,
  formatEventWhen,
  MESSAGE_KIND_LABEL,
  renderTemplate,
  type TemplateVars,
} from "@/lib/crm/core";
import { eventTimezone, rsvpUrl } from "@/lib/crm/events";
import type { SendResultDto } from "@/lib/crm/dto";
import type { SendInput } from "@/lib/crm/schemas";
import { prisma } from "@/lib/db";
import { sendFromAccount } from "@/lib/email/send";
import { normalizeRecipient, sendWhatsApp } from "@/lib/alerts/whatsapp";
import { HttpError, notFound } from "@/lib/http";

/** Au plus 200 destinataires par envoi : on garde la main (et la réputation de l'adresse d'envoi) ; relancer l'envoi traite la suite. */
export const MAX_BATCH = 200;
/** Trois échecs d'affilée = problème de compte ou de serveur, pas d'adresse : on arrête au lieu de tout marquer en échec. */
const MAX_CONSECUTIVE_FAILURES = 3;

interface EventForVars {
  title: string;
  startsAt: Date;
  venueName: string;
  venueAddress: string | null;
  city: string | null;
  product: { name: string };
}

export function templateVars(event: EventForVars, contact: { firstName: string; lastName: string | null; company: string | null }, token: string): TemplateVars {
  const when = formatEventWhen(event.startsAt, eventTimezone());
  return {
    prenom: contact.firstName,
    nom: contact.lastName ?? "",
    entreprise: contact.company ?? "",
    evenement: event.title,
    produit: event.product.name,
    date: when.date,
    heure: when.time,
    lieu: [event.venueName, event.city].filter(Boolean).join(", "),
    adresse: event.venueAddress ?? "",
    lien: rsvpUrl(token),
  };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Envoi impossible.").slice(0, 500);

export async function sendEventMessages(eventId: string, input: SendInput): Promise<SendResultDto> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { product: { select: { name: true } } } });
  if (!event) throw notFound("Événement");
  if (event.status === "CANCELLED" && (input.kind === "INVITATION" || input.kind === "REMINDER")) throw new HttpError(409, "Cet événement est annulé : aucune invitation ni rappel ne peut partir.");
  if (input.kind === "INVITATION" && !/\{\{\s*lien\s*\}\}/i.test(input.body)) {
    throw new HttpError(400, "L'invitation doit contenir {{lien}} : c'est par ce lien personnel que le prospect répond.");
  }
  const isWhatsApp = input.channel === "WHATSAPP";
  const account = !isWhatsApp && input.accountId ? await prisma.account.findUnique({ where: { id: input.accountId } }) : null;
  if (!isWhatsApp && !account) throw notFound("Compte e-mail");
  const signature = account?.signature?.trim() ? `\n\n${account.signature.trim()}` : "";

  const result: SendResultDto = { sent: 0, simulated: 0, failed: 0, skippedNoEmail: 0, skippedOptOut: 0, skippedAlready: 0, remaining: 0, aborted: false, firstError: null, test: !!input.test };

  // Envoi d'essai : un exemplaire, à l'adresse du compte expéditeur ou au numéro de test
  if (input.test) {
    const vars = templateVars(event, { firstName: "Prénom", lastName: "Nom", company: "Entreprise" }, "apercu-du-lien");
    const testBody = renderTemplate(input.body, vars) + signature;
    const testSubject = `[ESSAI] ${renderTemplate(input.subject, vars)}`;
    try {
      if (isWhatsApp) {
        // Envoi WhatsApp de test à WHATSAPP_TO s'il est configuré
        const to = process.env.WHATSAPP_TO;
        if (!to) throw new HttpError(400, "Variable WHATSAPP_TO non configurée dans .env pour recevoir le test.");
        await sendWhatsApp(to, `*${testSubject}*\n\n${testBody}`);
        result.sent = 1;
      } else if (account) {
        const r = await sendFromAccount({ accountId: account.id, to: [account.email], subject: testSubject, text: testBody });
        result[r.simulated ? "simulated" : "sent"] = 1;
      }
    } catch (err) {
      result.failed = 1;
      result.firstError = errorText(err);
    }
    return result;
  }

  const statuses = AUDIENCE_STATUSES[input.audience];
  const guests = await prisma.eventGuest.findMany({
    where: { eventId, status: { in: statuses }, ...(input.guestIds ? { id: { in: input.guestIds } } : {}) },
    include: { contact: true, messages: { where: { kind: input.kind, status: { in: ["SENT", "SIMULATED"] } }, select: { id: true }, take: 1 } },
    orderBy: { createdAt: "asc" },
  });

  const todo = [];
  for (const g of guests) {
    if (g.contact.optOutAt) result.skippedOptOut++;
    else if (!isWhatsApp && !g.contact.email) result.skippedNoEmail++;
    else if (isWhatsApp && !normalizeRecipient(g.contact.phone)) result.skippedNoEmail++;
    else if (g.messages.length && !input.guestIds) result.skippedAlready++; // déjà reçu ce message
    else todo.push(g);
  }
  result.remaining = Math.max(0, todo.length - MAX_BATCH);

  let consecutiveFailures = 0;
  for (const g of todo.slice(0, MAX_BATCH)) {
    const vars = templateVars(event, g.contact, g.token);
    const subject = renderTemplate(input.subject, vars);
    const body = renderTemplate(input.body, vars);
    const destination = isWhatsApp
      ? (normalizeRecipient(g.contact.phone) as string)
      : (g.contact.email as string);

    const base = {
      contactId: g.contactId,
      eventId,
      guestId: g.id,
      kind: input.kind,
      channel: isWhatsApp ? "WHATSAPP" : "EMAIL",
      toAddress: destination,
      subject,
      body,
      accountId: account?.id ?? null,
    };

    try {
      let isSimulated = false;
      if (isWhatsApp) {
        await sendWhatsApp(destination, `*${subject}*\n\n${body}`);
      } else if (account) {
        const r = await sendFromAccount({ accountId: account.id, to: [destination], subject, text: body + signature });
        isSimulated = r.simulated;
      }
      consecutiveFailures = 0;
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.outreachMessage.create({ data: { ...base, status: isSimulated ? "SIMULATED" : "SENT" } });
        await tx.eventGuest.update({
          where: { id: g.id },
          data: input.kind === "INVITATION" ? { ...(g.status === "TARGETED" ? { status: "INVITED" } : {}), invitedAt: g.invitedAt ?? now } : input.kind === "REMINDER" ? { remindedAt: now } : {},
        });
        await tx.contactActivity.create({
          data: {
            contactId: g.contactId,
            kind: "INVITATION",
            summary: `${MESSAGE_KIND_LABEL[input.kind]} (${isWhatsApp ? "WhatsApp" : "E-mail"}) : ${event.title}`,
            eventId,
          },
        });
        await tx.contact.update({ where: { id: g.contactId }, data: { lastContactedAt: now } });
        if (input.kind === "INVITATION") await tx.contact.updateMany({ where: { id: g.contactId, status: "NEW" }, data: { status: "CONTACTED" } });
      });
      result[isSimulated ? "simulated" : "sent"]++;
    } catch (err) {
      const message = errorText(err);
      await prisma.outreachMessage.create({ data: { ...base, status: "FAILED", error: message } });
      result.failed++;
      result.firstError ??= message;
      if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        result.aborted = true;
        break;
      }
    }
  }

  // Les premières invitations ouvrent l'événement : le lien de réponse est désormais en circulation.
  if (input.kind === "INVITATION" && result.sent + result.simulated > 0 && event.status === "DRAFT") {
    await prisma.event.update({ where: { id: eventId }, data: { status: "OPEN" } });
  }
  return result;
}

import type { Prisma } from "@/generated/prisma/client";
import {
  GUEST_STATUS_LABEL,
  guestCounts,
  isEmptyTarget,
  parseTarget,
  toCsv,
  fullName,
  type EventTarget,
  type GuestStatusKey,
} from "@/lib/crm/core";
import { contactWhereFromTarget, logActivity, newToken } from "@/lib/crm/contacts";
import type { AudiencePreviewDto, CampaignDetailDto, CampaignDto, EventDetailDto, EventDto, GuestDto } from "@/lib/crm/dto";
import type { campaignCreateSchema, campaignPatchSchema, eventCreateSchema, eventPatchSchema, eventQuerySchema, guestAddSchema, guestPatchSchema } from "@/lib/crm/schemas";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { HttpError, notFound } from "@/lib/http";
import type { z } from "zod";

// ── Événements ───────────────────────────────────────────────────────────────

const eventInclude = {
  campaign: { select: { name: true } },
  product: { select: { name: true } },
  guests: { select: { status: true, companions: true, invitedAt: true } },
} satisfies Prisma.EventInclude;
type EventRow = Prisma.EventGetPayload<{ include: typeof eventInclude }>;

export const toEventDto = (e: EventRow): EventDto => ({
  id: e.id,
  title: e.title,
  campaignId: e.campaignId,
  campaignName: e.campaign?.name ?? null,
  productId: e.productId,
  productName: e.product.name,
  status: e.status,
  venueName: e.venueName,
  venueAddress: e.venueAddress,
  city: e.city,
  startsAt: e.startsAt.toISOString(),
  endsAt: e.endsAt?.toISOString() ?? null,
  capacity: e.capacity,
  description: e.description,
  targetNote: e.targetNote,
  target: parseTarget(e.target),
  counts: guestCounts(e.guests),
  invitationsSent: e.guests.filter((g) => g.invitedAt).length,
});

/** Adresse publique de l'application, sans « / » final : base des liens de réponse envoyés aux invités. */
export const publicBaseUrl = () => getEnv().APP_URL.replace(/\/+$/, "");
export const rsvpUrl = (token: string) => `${publicBaseUrl()}/rsvp/${token}`;
/** Fuseau des dates écrites dans les messages (variable facultative EVENT_TIMEZONE ; le serveur tourne souvent en UTC). */
export const eventTimezone = () => process.env.EVENT_TIMEZONE?.trim() || "Africa/Abidjan";

async function assertRefs(productId: string | undefined, campaignId: string | null | undefined) {
  if (productId && !(await prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) throw new HttpError(400, "Produit introuvable.");
  if (campaignId && !(await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true } }))) throw new HttpError(400, "Campagne introuvable.");
}

function assertDates(startsAt: Date, endsAt: Date | null) {
  if (endsAt && endsAt <= startsAt) throw new HttpError(400, "La fin de l'événement doit être après son début.");
}

export async function listEvents(q: z.infer<typeof eventQuerySchema>): Promise<EventDto[]> {
  const now = new Date();
  const where: Prisma.EventWhereInput = {
    ...(q.campaignId ? { campaignId: q.campaignId } : {}),
    ...(q.productId ? { productId: q.productId } : {}),
    ...(q.when === "upcoming" ? { startsAt: { gte: now } } : q.when === "past" ? { startsAt: { lt: now } } : {}),
  };
  const rows = await prisma.event.findMany({ where, include: eventInclude, orderBy: { startsAt: q.when === "upcoming" ? "asc" : "desc" }, take: 300 });
  return rows.map(toEventDto);
}

export async function createEvent(input: z.infer<typeof eventCreateSchema>): Promise<EventDto> {
  await assertRefs(input.productId, input.campaignId);
  const startsAt = new Date(input.startsAt);
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  assertDates(startsAt, endsAt);
  const row = await prisma.event.create({
    data: {
      title: input.title,
      campaignId: input.campaignId ?? null,
      productId: input.productId,
      status: input.status ?? "DRAFT",
      venueName: input.venueName,
      venueAddress: input.venueAddress ?? null,
      city: input.city ?? null,
      startsAt,
      endsAt,
      capacity: input.capacity ?? null,
      description: input.description ?? null,
      targetNote: input.targetNote ?? null,
      target: input.target && !isEmptyTarget(input.target) ? JSON.stringify(input.target) : null,
    },
    include: eventInclude,
  });
  return toEventDto(row);
}

export async function updateEvent(id: string, patch: z.infer<typeof eventPatchSchema>): Promise<EventDto> {
  const current = await prisma.event.findUnique({ where: { id } });
  if (!current) throw notFound("Événement");
  await assertRefs(patch.productId, patch.campaignId);
  const startsAt = patch.startsAt ? new Date(patch.startsAt) : current.startsAt;
  const endsAt = patch.endsAt !== undefined ? (patch.endsAt ? new Date(patch.endsAt) : null) : current.endsAt;
  assertDates(startsAt, endsAt);

  const data: Prisma.EventUncheckedUpdateInput = { startsAt, endsAt };
  for (const k of ["title", "productId", "status", "venueName"] as const) if (patch[k] !== undefined) data[k] = patch[k];
  for (const k of ["venueAddress", "city", "description", "targetNote"] as const) if (patch[k] !== undefined) data[k] = patch[k];
  if (patch.campaignId !== undefined) data.campaignId = patch.campaignId || null;
  if (patch.capacity !== undefined) data.capacity = patch.capacity ?? null;
  if (patch.target !== undefined) data.target = patch.target && !isEmptyTarget(patch.target) ? JSON.stringify(patch.target) : null;
  return toEventDto(await prisma.event.update({ where: { id }, data, include: eventInclude }));
}

export async function deleteEvent(id: string): Promise<void> {
  const r = await prisma.event.deleteMany({ where: { id } });
  if (!r.count) throw notFound("Événement");
}

export async function getEventDetail(id: string): Promise<EventDetailDto> {
  const row = await prisma.event.findUnique({
    where: { id },
    include: {
      ...eventInclude,
      guests: {
        include: {
          contact: true,
          messages: { orderBy: { sentAt: "desc" }, take: 1, select: { status: true, error: true } },
        },
        orderBy: [{ createdAt: "asc" }],
      },
    },
  });
  if (!row) throw notFound("Événement");
  const guests: GuestDto[] = row.guests.map((g) => ({
    id: g.id,
    contactId: g.contactId,
    name: fullName(g.contact),
    email: g.contact.email,
    phone: g.contact.phone,
    company: g.contact.company,
    contactStatus: g.contact.status,
    optedOut: g.contact.optOutAt !== null,
    status: g.status,
    companions: g.companions,
    note: g.note,
    invitedAt: g.invitedAt?.toISOString() ?? null,
    respondedAt: g.respondedAt?.toISOString() ?? null,
    attendedAt: g.attendedAt?.toISOString() ?? null,
    remindedAt: g.remindedAt?.toISOString() ?? null,
    rsvpUrl: rsvpUrl(g.token),
    lastError: g.messages[0]?.status === "FAILED" ? (g.messages[0].error ?? "Échec d'envoi") : null,
  }));
  return { event: toEventDto(row), guests };
}

// ── Invités ──────────────────────────────────────────────────────────────────

/** Ajoute des prospects à la liste des invités (statut « ciblé ») ; ceux qui y sont déjà sont ignorés. */
export async function addGuestsByIds(eventId: string, contactIds: string[]): Promise<{ added: number; skipped: number }> {
  if (!(await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } }))) throw notFound("Événement");
  const ids = [...new Set(contactIds)];
  const [contacts, existing] = await Promise.all([
    prisma.contact.findMany({ where: { id: { in: ids }, archivedAt: null }, select: { id: true } }),
    prisma.eventGuest.findMany({ where: { eventId, contactId: { in: ids } }, select: { contactId: true } }),
  ]);
  const already = new Set(existing.map((g) => g.contactId));
  const toAdd = contacts.filter((c) => !already.has(c.id));
  if (toAdd.length) await prisma.eventGuest.createMany({ data: toAdd.map((c) => ({ eventId, contactId: c.id, token: newToken() })) });
  return { added: toAdd.length, skipped: ids.length - toAdd.length };
}

export async function addGuests(eventId: string, input: z.infer<typeof guestAddSchema>): Promise<{ added: number; skipped: number }> {
  const ids = new Set(input.contactIds ?? []);
  if (input.target && !isEmptyTarget(input.target)) {
    const rows = await prisma.contact.findMany({ where: contactWhereFromTarget(input.target as EventTarget), select: { id: true }, take: 5000 });
    for (const r of rows) ids.add(r.id);
  } else if (input.target && !(input.contactIds?.length)) {
    throw new HttpError(400, "Aucun critère de ciblage : choisis au moins une étape, une étiquette, une ville ou un produit.");
  }
  return addGuestsByIds(eventId, [...ids]);
}

export async function previewAudience(eventId: string, target: EventTarget): Promise<AudiencePreviewDto> {
  if (isEmptyTarget(target)) return { matching: 0, withEmail: 0, alreadyGuests: 0, sample: [] };
  const where = contactWhereFromTarget(target);
  const [matching, withEmail, alreadyGuests, sample] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.count({ where: { AND: [where, { email: { not: null } }] } }),
    prisma.contact.count({ where: { AND: [where, { guests: { some: { eventId } } }] } }),
    prisma.contact.findMany({ where, select: { id: true, firstName: true, lastName: true, company: true }, orderBy: { updatedAt: "desc" }, take: 8 }),
  ]);
  return { matching, withEmail, alreadyGuests, sample: sample.map((c) => ({ id: c.id, name: fullName(c), company: c.company })) };
}

export async function patchGuest(eventId: string, guestId: string, patch: z.infer<typeof guestPatchSchema>): Promise<void> {
  const guest = await prisma.eventGuest.findFirst({ where: { id: guestId, eventId }, include: { event: { select: { title: true } } } });
  if (!guest) throw notFound("Invité");
  const data: Prisma.EventGuestUpdateInput = {};
  const now = new Date();
  if (patch.companions !== undefined) data.companions = patch.companions;
  if (patch.note !== undefined) data.note = patch.note;
  const statusChanged = patch.status !== undefined && patch.status !== guest.status;
  if (patch.status !== undefined) {
    data.status = patch.status;
    if (["ACCEPTED", "MAYBE", "DECLINED"].includes(patch.status)) data.respondedAt = now;
    if (patch.status === "ATTENDED") {
      data.attendedAt = now;
      if (!guest.respondedAt) data.respondedAt = now;
    } else if (guest.attendedAt) data.attendedAt = null; // on revient en arrière : la présence n'est plus acquise
    if (patch.status === "INVITED" && !guest.invitedAt) data.invitedAt = now;
    if (patch.status === "TARGETED") {
      data.invitedAt = null;
      data.respondedAt = null;
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.eventGuest.update({ where: { id: guestId }, data });
    if (statusChanged && patch.status && patch.status !== "TARGETED") {
      const kind = patch.status === "ATTENDED" || patch.status === "NO_SHOW" ? "ATTENDANCE" : "RSVP";
      await logActivity(tx, guest.contactId, kind, `${guest.event.title} : ${GUEST_STATUS_LABEL[patch.status].toLowerCase()} (saisi par vous)`, eventId);
    }
  });
}

export async function removeGuest(eventId: string, guestId: string): Promise<void> {
  const r = await prisma.eventGuest.deleteMany({ where: { id: guestId, eventId } });
  if (!r.count) throw notFound("Invité");
}

/**
 * Clôture l'événement : il passe en « Terminé » et les confirmés qui n'ont pas été pointés deviennent « Absents »
 * (les « peut-être » et les sans-réponse restent tels quels : on ne sait pas).
 */
export async function closeEvent(id: string): Promise<{ noShow: number }> {
  const event = await prisma.event.findUnique({ where: { id }, select: { id: true, title: true, status: true } });
  if (!event) throw notFound("Événement");
  if (event.status === "CANCELLED") throw new HttpError(409, "Cet événement est annulé.");
  return prisma.$transaction(async (tx) => {
    const missing = await tx.eventGuest.findMany({ where: { eventId: id, status: "ACCEPTED" }, select: { id: true, contactId: true } });
    if (missing.length) {
      await tx.eventGuest.updateMany({ where: { id: { in: missing.map((m) => m.id) } }, data: { status: "NO_SHOW" } });
      for (const m of missing) await logActivity(tx, m.contactId, "ATTENDANCE", `${event.title} : absent`, id);
    }
    await tx.event.update({ where: { id }, data: { status: "DONE" } });
    return { noShow: missing.length };
  });
}

export async function exportEventCsv(id: string): Promise<{ filename: string; csv: string }> {
  const detail = await getEventDetail(id);
  const full = await prisma.eventGuest.findMany({ where: { eventId: id }, include: { contact: true }, orderBy: { createdAt: "asc" } });
  const byId = new Map(full.map((g) => [g.id, g]));
  const fmt = (iso: string | null) => (iso ? iso.slice(0, 16).replace("T", " ") : "");
  const rows: (string | number | null)[][] = [["Prénom", "Nom", "Entreprise", "Poste", "E-mail", "Téléphone", "Statut", "Accompagnants", "Invité le", "Réponse le", "Présent le"]];
  for (const g of detail.guests) {
    const c = byId.get(g.id)?.contact;
    rows.push([c?.firstName ?? "", c?.lastName ?? "", g.company, c?.jobTitle ?? "", g.email, g.phone, GUEST_STATUS_LABEL[g.status as GuestStatusKey], g.companions, fmt(g.invitedAt), fmt(g.respondedAt), fmt(g.attendedAt)]);
  }
  const slug = detail.event.title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50) || "evenement";
  return { filename: `invites-${slug}.csv`, csv: toCsv(rows) };
}

// ── Campagnes ────────────────────────────────────────────────────────────────

const campaignInclude = {
  product: { select: { name: true } },
  events: { select: { guests: { select: { status: true, companions: true } } } },
} satisfies Prisma.CampaignInclude;
type CampaignRow = Prisma.CampaignGetPayload<{ include: typeof campaignInclude }>;

const toCampaignDto = (c: CampaignRow): CampaignDto => ({
  id: c.id,
  name: c.name,
  objective: c.objective,
  productId: c.productId,
  productName: c.product?.name ?? null,
  status: c.status,
  startsAt: c.startsAt?.toISOString() ?? null,
  endsAt: c.endsAt?.toISOString() ?? null,
  eventCount: c.events.length,
  counts: guestCounts(c.events.flatMap((e) => e.guests)),
});

export async function listCampaigns(): Promise<CampaignDto[]> {
  const rows = await prisma.campaign.findMany({ include: campaignInclude, orderBy: [{ createdAt: "desc" }], take: 200 });
  return rows.map(toCampaignDto);
}

export async function getCampaignDetail(id: string): Promise<CampaignDetailDto> {
  const row = await prisma.campaign.findUnique({ where: { id }, include: campaignInclude });
  if (!row) throw notFound("Campagne");
  return { campaign: toCampaignDto(row), events: await listEvents({ when: "all", campaignId: id }) };
}

async function assertProduct(productId: string | null | undefined) {
  if (productId && !(await prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) throw new HttpError(400, "Produit introuvable.");
}

export async function createCampaign(input: z.infer<typeof campaignCreateSchema>): Promise<CampaignDto> {
  await assertProduct(input.productId);
  const row = await prisma.campaign.create({
    data: {
      name: input.name,
      objective: input.objective ?? null,
      productId: input.productId ?? null,
      status: input.status ?? "DRAFT",
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
    },
    include: campaignInclude,
  });
  return toCampaignDto(row);
}

export async function updateCampaign(id: string, patch: z.infer<typeof campaignPatchSchema>): Promise<CampaignDto> {
  if (!(await prisma.campaign.findUnique({ where: { id }, select: { id: true } }))) throw notFound("Campagne");
  await assertProduct(patch.productId);
  const data: Prisma.CampaignUncheckedUpdateInput = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.objective !== undefined) data.objective = patch.objective;
  if (patch.productId !== undefined) data.productId = patch.productId || null;
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.startsAt !== undefined) data.startsAt = patch.startsAt ? new Date(patch.startsAt) : null;
  if (patch.endsAt !== undefined) data.endsAt = patch.endsAt ? new Date(patch.endsAt) : null;
  return toCampaignDto(await prisma.campaign.update({ where: { id }, data, include: campaignInclude }));
}

/** Supprime la campagne ; ses événements sont conservés (ils redeviennent « hors campagne »). */
export async function deleteCampaign(id: string): Promise<void> {
  const r = await prisma.campaign.deleteMany({ where: { id } });
  if (!r.count) throw notFound("Campagne");
}

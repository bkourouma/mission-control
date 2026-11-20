import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { CONTACT_STATUSES, fullName, normalizeTags, parseTags, STATUS_LABEL, tagNeedle, type ContactStatusKey, type EventTarget } from "@/lib/crm/core";
import type { ActivityDto, ContactDetailDto, ContactDto, ContactListDto, ImportResultDto, MessageDto } from "@/lib/crm/dto";
import type { activityCreateSchema, contactCreateSchema, contactImportSchema, contactPatchSchema, contactQuerySchema } from "@/lib/crm/schemas";
import { calculateLeadScore } from "@/lib/crm/scoring";
import { prisma } from "@/lib/db";
import { recordCrmQualification } from "@/lib/seo/operations/business";
import { HttpError, notFound } from "@/lib/http";
import type { z } from "zod";

type Tx = Prisma.TransactionClient;

const include = {
  interests: { select: { productId: true } },
  guests: { select: { status: true, respondedAt: true, attendedAt: true } },
  _count: { select: { guests: true } },
} satisfies Prisma.ContactInclude;
type Row = Prisma.ContactGetPayload<{ include: typeof include }>;

export const toContactDto = (c: Row): ContactDto => ({
  id: c.id,
  firstName: c.firstName,
  lastName: c.lastName,
  email: c.email,
  phone: c.phone,
  company: c.company,
  jobTitle: c.jobTitle,
  city: c.city,
  country: c.country,
  status: c.status,
  source: c.source,
  sourceDetail: c.sourceDetail,
  tags: parseTags(c.tags),
  notes: c.notes,
  nextAction: c.nextAction,
  nextActionAt: c.nextActionAt?.toISOString() ?? null,
  lastContactedAt: c.lastContactedAt?.toISOString() ?? null,
  lostReason: c.lostReason,
  consentAt: c.consentAt?.toISOString() ?? null,
  optOutAt: c.optOutAt?.toISOString() ?? null,
  archived: c.archivedAt !== null,
  productIds: c.interests.map((i) => i.productId),
  eventCount: c._count.guests,
  score: calculateLeadScore({ contact: c }),
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

/** Jeton de lien public : 18 octets aléatoires = 144 bits, impossible à deviner. */
export const newToken = () => randomBytes(18).toString("base64url");

export async function logActivity(db: Tx | typeof prisma, contactId: string, kind: ActivityDto["kind"], summary: string, eventId?: string | null) {
  return db.contactActivity.create({ data: { contactId, kind, summary: summary.slice(0, 2000), eventId: eventId ?? null } });
}

/** Critères de ciblage → filtre base. Jamais les désinscrits ni les archivés. */
export function contactWhereFromTarget(t: EventTarget): Prisma.ContactWhereInput {
  const and: Prisma.ContactWhereInput[] = [{ archivedAt: null }, { optOutAt: null }];
  if (t.statuses?.length) and.push({ status: { in: t.statuses } });
  if (t.sources?.length) and.push({ source: { in: t.sources } });
  if (t.tags?.length) and.push({ OR: t.tags.map((tag) => ({ tags: { contains: tagNeedle(tag) } })) });
  const cities = t.cities?.map((c) => c.trim()).filter(Boolean);
  if (cities?.length) and.push({ OR: cities.map((city) => ({ city: { contains: city } })) });
  if (t.productIds?.length) and.push({ interests: { some: { productId: { in: t.productIds } } } });
  if (t.companyContains?.trim()) and.push({ company: { contains: t.companyContains.trim() } });
  if (t.jobTitleContains?.trim()) and.push({ jobTitle: { contains: t.jobTitleContains.trim() } });
  return { AND: and };
}

function searchWhere(q: string): Prisma.ContactWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => ({ OR: (["firstName", "lastName", "email", "company", "phone", "sourceDetail", "city"] as const).map((f) => ({ [f]: { contains: term } })) }));
}

export async function listContacts(q: z.infer<typeof contactQuerySchema>): Promise<ContactListDto> {
  const and: Prisma.ContactWhereInput[] = [q.archived ? { archivedAt: { not: null } } : { archivedAt: null }];
  if (q.q) and.push(...searchWhere(q.q));
  if (q.status) and.push({ status: q.status });
  if (q.source) and.push({ source: q.source });
  if (q.tag) and.push({ tags: { contains: tagNeedle(q.tag) } });
  if (q.productId) and.push({ interests: { some: { productId: q.productId } } });
  if (q.eventId) and.push({ guests: { some: { eventId: q.eventId } } });
  if (q.due) and.push({ nextActionAt: { lte: new Date(Date.now() + 86_400_000 - 1) }, status: { notIn: ["WON", "LOST"] } });
  const where: Prisma.ContactWhereInput = { AND: and };

  const [rows, total, groups, tagRows] = await Promise.all([
    prisma.contact.findMany({ where, include, orderBy: q.due ? [{ nextActionAt: "asc" }] : [{ updatedAt: "desc" }], take: q.take }),
    prisma.contact.count({ where }),
    prisma.contact.groupBy({ by: ["status"], where: { archivedAt: null }, _count: { _all: true } }),
    prisma.contact.findMany({ where: { archivedAt: null, tags: { not: "" } }, select: { tags: true }, take: 2000 }),
  ]);
  const byStatus = Object.fromEntries(CONTACT_STATUSES.map((s) => [s, 0])) as Record<ContactStatusKey, number>;
  for (const g of groups) byStatus[g.status] = g._count._all;
  const tags = [...new Set(tagRows.flatMap((r) => parseTags(r.tags)))].sort();
  return { contacts: rows.map(toContactDto), total, byStatus, tags };
}

export async function getContactDetail(id: string): Promise<ContactDetailDto> {
  const row = await prisma.contact.findUnique({
    where: { id },
    include: {
      ...include,
      activities: { orderBy: { createdAt: "desc" }, take: 100, include: { event: { select: { title: true } } } },
      guests: { include: { event: { select: { id: true, title: true, startsAt: true, status: true } } }, orderBy: { event: { startsAt: "desc" } } },
      messages: { orderBy: { sentAt: "desc" }, take: 30, include: { event: { select: { title: true } } } },
    },
  });
  if (!row) throw notFound("Prospect");
  const messages: MessageDto[] = row.messages.map((m) => ({ id: m.id, kind: m.kind, subject: m.subject, status: m.status, error: m.error, eventTitle: m.event?.title ?? null, sentAt: m.sentAt.toISOString() }));
  return {
    contact: toContactDto(row),
    activities: row.activities.map((a) => ({ id: a.id, kind: a.kind, summary: a.summary, eventId: a.eventId, eventTitle: a.event?.title ?? null, createdAt: a.createdAt.toISOString() })),
    participations: row.guests.map((g) => ({
      guestId: g.id,
      eventId: g.event.id,
      eventTitle: g.event.title,
      startsAt: g.event.startsAt.toISOString(),
      eventStatus: g.event.status,
      status: g.status,
      companions: g.companions,
    })),
    messages,
  };
}

async function assertProducts(ids: string[] | undefined) {
  if (!ids?.length) return;
  const found = await prisma.product.count({ where: { id: { in: ids } } });
  if (found !== new Set(ids).size) throw new HttpError(400, "Un produit sélectionné n'existe plus.");
}

async function duplicateOf(email: string, exceptId?: string) {
  const dup = await prisma.contact.findUnique({ where: { email }, select: { id: true, firstName: true, lastName: true } });
  if (dup && dup.id !== exceptId) throw new HttpError(409, `Un prospect avec cette adresse existe déjà : ${fullName(dup)}.`);
}

export async function createContact(input: z.infer<typeof contactCreateSchema>): Promise<ContactDto> {
  const firstName = input.firstName?.trim();
  if (!firstName) throw new HttpError(400, "Le prénom est obligatoire.");
  if (input.email) await duplicateOf(input.email);
  await assertProducts(input.productIds);
  const status = input.status ?? "NEW";
  const row = await prisma.$transaction(async tx => {
    const created=await tx.contact.create({
    data: {
      firstName,
      lastName: input.lastName ?? null,
      email: input.email ?? null,
      phone: input.phone ?? null,
      company: input.company ?? null,
      jobTitle: input.jobTitle ?? null,
      city: input.city ?? null,
      country: input.country ?? null,
      status,
      source: input.source ?? "OTHER",
      sourceDetail: input.sourceDetail ?? null,
      tags: normalizeTags(input.tags),
      notes: input.notes ?? null,
      nextAction: input.nextAction ?? null,
      nextActionAt: input.nextActionAt ? new Date(input.nextActionAt) : null,
      lostReason: status === "LOST" ? (input.lostReason ?? null) : null,
      consentAt: input.consent ? new Date() : null,
      interests: input.productIds?.length ? { create: [...new Set(input.productIds)].map((productId) => ({ productId })) } : undefined,
    },
    include,
    });
    if(status==="QUALIFIED") {
      const activity=await logActivity(tx,created.id,"STATUS_CHANGE","Création → Qualifié");
      await recordCrmQualification(tx,created.id,activity.id,activity.createdAt);
    }
    return created;
  });
  return toContactDto(row);
}

export async function updateContact(id: string, patch: z.infer<typeof contactPatchSchema>): Promise<ContactDto> {
  const current = await prisma.contact.findUnique({ where: { id } });
  if (!current) throw notFound("Prospect");
  if (patch.email) await duplicateOf(patch.email, id);
  await assertProducts(patch.productIds);

  const data: Prisma.ContactUpdateInput = {};
  if (patch.firstName !== undefined) data.firstName = patch.firstName;
  for (const k of ["lastName", "email", "phone", "company", "jobTitle", "city", "country", "sourceDetail", "notes", "nextAction"] as const) if (patch[k] !== undefined) data[k] = patch[k];
  if (patch.source !== undefined) data.source = patch.source;
  if (patch.tags !== undefined) data.tags = normalizeTags(patch.tags);
  if (patch.nextActionAt !== undefined) data.nextActionAt = patch.nextActionAt ? new Date(patch.nextActionAt) : null;
  if (patch.consent !== undefined) data.consentAt = patch.consent ? (current.consentAt ?? new Date()) : null;
  if (patch.archived !== undefined) data.archivedAt = patch.archived ? new Date() : null;
  if (patch.optOut !== undefined) data.optOutAt = patch.optOut ? (current.optOutAt ?? new Date()) : null;

  const statusChanged = patch.status !== undefined && patch.status !== current.status;
  if (patch.status !== undefined) data.status = patch.status;
  const finalStatus = patch.status ?? current.status;
  if (patch.lostReason !== undefined) data.lostReason = finalStatus === "LOST" ? patch.lostReason : null;
  else if (statusChanged && finalStatus !== "LOST") data.lostReason = null;
  // Une relance n'a plus de sens pour un prospect gagné ou perdu.
  if (statusChanged && (finalStatus === "WON" || finalStatus === "LOST")) {
    data.nextAction = null;
    data.nextActionAt = null;
  }

  const row = await prisma.$transaction(async (tx) => {
    const actual=await tx.contact.findUnique({where:{id},select:{status:true}});
    if(!actual)throw notFound("Prospect");
    const changedInTransaction=patch.status!==undefined&&patch.status!==actual.status;
    if (patch.productIds) {
      await tx.contactProduct.deleteMany({ where: { contactId: id } });
      await tx.contactProduct.createMany({ data: [...new Set(patch.productIds)].map((productId) => ({ contactId: id, productId })) });
    }
    const updated=await tx.contact.update({where:{id},data,include});
    if (changedInTransaction) {
      const activity=await logActivity(tx, id, "STATUS_CHANGE", `${STATUS_LABEL[actual.status]} → ${STATUS_LABEL[finalStatus]}`);
      if(finalStatus==="QUALIFIED") await recordCrmQualification(tx,id,activity.id,activity.createdAt);
    }
    if (patch.optOut === true && !current.optOutAt) await logActivity(tx, id, "NOTE", "Désinscrit : ne reçoit plus d'invitations.");
    return updated;
  });
  return toContactDto(row);
}

export async function deleteContact(id: string): Promise<void> {
  const r = await prisma.contact.deleteMany({ where: { id } });
  if (!r.count) throw notFound("Prospect");
}

export async function addActivity(contactId: string, input: z.infer<typeof activityCreateSchema>): Promise<void> {
  if (!(await prisma.contact.findUnique({ where: { id: contactId }, select: { id: true } }))) throw notFound("Prospect");
  if (input.eventId && !(await prisma.event.findUnique({ where: { id: input.eventId }, select: { id: true } }))) throw new HttpError(400, "Événement introuvable.");
  await prisma.$transaction(async (tx) => {
    await logActivity(tx, contactId, input.kind, input.summary, input.eventId);
    // Un appel, un e-mail ou un rendez-vous consigné = un contact établi ; le prospect « nouveau » passe à « contacté ».
    if (input.kind !== "NOTE") {
      await tx.contact.update({ where: { id: contactId }, data: { lastContactedAt: new Date() } });
      await tx.contact.updateMany({ where: { id: contactId, status: "NEW" }, data: { status: "CONTACTED" } });
    }
  });
}

export async function importContacts(input: z.infer<typeof contactImportSchema>): Promise<ImportResultDto> {
  if (input.eventId && !(await prisma.event.findUnique({ where: { id: input.eventId }, select: { id: true } }))) throw new HttpError(400, "Événement introuvable.");
  const extraTags = normalizeTags(input.tags);
  const result: ImportResultDto = { created: 0, duplicates: 0, invalid: [], addedToEvent: 0 };
  const contactIds: string[] = [];
  const seen = new Set<string>();

  for (const [i, row] of input.contacts.entries()) {
    const email = row.email?.trim().toLowerCase() || null;
    if (email && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)) {
      result.invalid.push({ line: i + 1, reason: `adresse invalide « ${email} »` });
      continue;
    }
    if (email) {
      const existing = email && !seen.has(email) ? await prisma.contact.findUnique({ where: { email }, select: { id: true } }) : null;
      if (seen.has(email) || existing) {
        result.duplicates++;
        if (existing) contactIds.push(existing.id);
        continue;
      }
      seen.add(email);
    }
    const created = await prisma.contact.create({
      data: {
        firstName: row.firstName,
        lastName: row.lastName?.trim() || null,
        email,
        phone: row.phone?.trim() || null,
        company: row.company?.trim() || null,
        jobTitle: row.jobTitle?.trim() || null,
        city: row.city?.trim() || null,
        country: row.country?.trim() || null,
        tags: normalizeTags([...parseTags(normalizeTags(row.tags)), ...parseTags(extraTags)]),
        notes: row.notes?.trim() || null,
        source: input.source,
        sourceDetail: input.sourceDetail ?? null,
        activities: { create: { kind: "NOTE", summary: `Importé${input.sourceDetail ? ` — ${input.sourceDetail}` : ""}` } },
      },
      select: { id: true },
    });
    result.created++;
    contactIds.push(created.id);
  }

  if (input.eventId && contactIds.length) {
    const { addGuestsByIds } = await import("@/lib/crm/events");
    result.addedToEvent = (await addGuestsByIds(input.eventId, contactIds)).added;
  }
  return result;
}

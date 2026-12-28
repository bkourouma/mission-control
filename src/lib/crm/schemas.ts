import { z } from "zod";
import { AUDIENCES, CAMPAIGN_STATUSES, CONTACT_SOURCES, CONTACT_STATUSES, EMAIL_RE, EVENT_STATUSES, GUEST_STATUSES, MANUAL_ACTIVITY_KINDS, MESSAGE_KINDS } from "@/lib/crm/core";

/** Schémas partagés entre les routes API et les formulaires (zod tourne aussi dans le navigateur). */

/** Texte facultatif : vide → null (efface), absent → undefined (ne change rien). */
const text = (max: number) =>
  z
    .string()
    .max(max, `${max} caractères au plus`)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim() : null));
const requiredText = (max: number, message: string) => z.string().trim().min(1, message).max(max, `${max} caractères au plus`);
const isoDate = z.iso.datetime({ message: "Date invalide" });
const optionalDate = isoDate.nullish();

const email = z
  .string()
  .max(200)
  .nullish()
  .transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim().toLowerCase() : null))
  .refine((v) => !v || EMAIL_RE.test(v), "Adresse e-mail invalide");

// ── Prospects ────────────────────────────────────────────────────────────────

const contactFields = {
  firstName: requiredText(80, "Le prénom est obligatoire"),
  lastName: text(80),
  email,
  phone: text(40),
  company: text(120),
  jobTitle: text(120),
  city: text(80),
  country: text(80),
  status: z.enum(CONTACT_STATUSES),
  source: z.enum(CONTACT_SOURCES),
  sourceDetail: text(300),
  tags: z.union([z.string().max(600), z.array(z.string().max(30)).max(20)]).optional(),
  notes: text(5000),
  nextAction: text(200),
  nextActionAt: optionalDate,
  lostReason: text(300),
  productIds: z.array(z.string()).max(50).optional(),
  consent: z.boolean().optional(),
};

export const contactCreateSchema = z.object(contactFields).partial();
export const contactPatchSchema = z.object(contactFields).partial().extend({ archived: z.boolean().optional(), optOut: z.boolean().optional() });
export type ContactCreateInput = z.infer<typeof contactCreateSchema>;
export type ContactPatchInput = z.infer<typeof contactPatchSchema>;

export const contactQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(CONTACT_STATUSES).optional(),
  source: z.enum(CONTACT_SOURCES).optional(),
  tag: z.string().trim().max(30).optional(),
  productId: z.string().optional(),
  eventId: z.string().optional(),
  due: z.enum(["1"]).optional(), // relances à faire
  archived: z.enum(["1"]).optional(),
  take: z.coerce.number().int().min(1).max(500).default(200),
});

export const activityCreateSchema = z.object({ kind: z.enum(MANUAL_ACTIVITY_KINDS), summary: requiredText(2000, "Écrivez un court résumé"), eventId: z.string().nullish() });

export const contactImportSchema = z.object({
  contacts: z
    .array(
      z.object({
        firstName: requiredText(80, "Prénom manquant"),
        lastName: z.string().max(80).optional(),
        email: z.string().max(200).optional(),
        phone: z.string().max(40).optional(),
        company: z.string().max(120).optional(),
        jobTitle: z.string().max(120).optional(),
        city: z.string().max(80).optional(),
        country: z.string().max(80).optional(),
        tags: z.string().max(600).optional(),
        notes: z.string().max(5000).optional(),
      }),
    )
    .min(1, "Aucun prospect à importer")
    .max(2000, "2 000 prospects au plus par import"),
  source: z.enum(CONTACT_SOURCES).default("IMPORT"),
  sourceDetail: text(300),
  tags: z.string().max(600).optional(), // étiquettes ajoutées à tous les prospects importés
  eventId: z.string().nullish(), // et ajoutés à la liste des invités de cet événement
});

// ── Produits & services ──────────────────────────────────────────────────────

const productFields = {
  name: requiredText(120, "Le nom est obligatoire"),
  kind: z.enum(["PRODUCT", "SERVICE"]),
  tagline: text(200),
  description: text(5000),
  url: text(300),
  priceNote: text(200),
  siteId: z.string().nullish(),
};
export const productCreateSchema = z.object(productFields).partial();
export const productPatchSchema = z.object(productFields).partial().extend({ archived: z.boolean().optional() });

// ── Campagnes & événements ───────────────────────────────────────────────────

const campaignFields = {
  name: requiredText(120, "Le nom est obligatoire"),
  objective: text(500),
  productId: z.string().nullish(),
  status: z.enum(CAMPAIGN_STATUSES),
  startsAt: optionalDate,
  endsAt: optionalDate,
};
export const campaignCreateSchema = z.object(campaignFields).partial({ status: true, objective: true });
export const campaignPatchSchema = z.object(campaignFields).partial();

export const targetSchema = z.object({
  statuses: z.array(z.enum(CONTACT_STATUSES)).max(10).optional(),
  sources: z.array(z.enum(CONTACT_SOURCES)).max(10).optional(),
  tags: z.array(z.string().max(30)).max(20).optional(),
  cities: z.array(z.string().max(80)).max(20).optional(),
  productIds: z.array(z.string()).max(50).optional(),
  companyContains: z.string().max(120).optional(),
  jobTitleContains: z.string().max(120).optional(),
});

const eventFields = {
  title: requiredText(160, "Le titre est obligatoire"),
  campaignId: z.string().nullish(),
  productId: z.string().min(1, "Choisissez le produit ou service présenté"),
  status: z.enum(EVENT_STATUSES),
  venueName: requiredText(160, "Indiquez le lieu (hôtel, salle…)"),
  venueAddress: text(300),
  city: text(80),
  startsAt: isoDate,
  endsAt: optionalDate,
  capacity: z.number().int().min(1, "Au moins 1 place").max(100_000).nullish(),
  description: text(5000),
  targetNote: text(500),
  target: targetSchema.nullish(),
};
export const eventCreateSchema = z.object(eventFields).partial({
  status: true,
  venueAddress: true,
  city: true,
  endsAt: true,
  capacity: true,
  description: true,
  targetNote: true,
  target: true,
  campaignId: true,
});
export const eventPatchSchema = z.object(eventFields).partial();
export type EventCreateInput = z.infer<typeof eventCreateSchema>;
export type EventPatchInput = z.infer<typeof eventPatchSchema>;

export const eventQuerySchema = z.object({
  when: z.enum(["upcoming", "past", "all"]).default("all"),
  campaignId: z.string().optional(),
  productId: z.string().optional(),
});

/** Ajouter des invités : par sélection de prospects, par critères, ou les deux. */
export const guestAddSchema = z
  .object({ contactIds: z.array(z.string()).max(2000).optional(), target: targetSchema.optional() })
  .refine((v) => (v.contactIds?.length ?? 0) > 0 || v.target, "Choisissez des prospects ou des critères de ciblage");

export const guestPatchSchema = z.object({
  status: z.enum(GUEST_STATUSES).optional(),
  companions: z.number().int().min(0).max(20).optional(),
  note: text(500),
}).partial();

export const audienceQuerySchema = z.object({ target: targetSchema });

export const sendSchema = z.object({
  kind: z.enum(MESSAGE_KINDS),
  channel: z.enum(["EMAIL", "WHATSAPP"]).default("EMAIL"),
  audience: z.enum(AUDIENCES),
  accountId: z.string().optional(), // requis si channel = EMAIL
  subject: requiredText(200, "L'objet est obligatoire"),
  body: requiredText(10_000, "Le message est vide"),
  guestIds: z.array(z.string()).max(500).optional(), // restreint l'envoi à ces invités (parmi le public choisi)
  test: z.boolean().optional(), // n'envoie qu'à l'adresse du compte expéditeur, sans rien enregistrer
});
export type SendInput = z.input<typeof sendSchema>;

// ── Réponse publique (lien dans l'invitation) ────────────────────────────────

export const rsvpSchema = z.object({
  response: z.enum(["ACCEPTED", "MAYBE", "DECLINED"]),
  companions: z.number().int().min(0).max(5).default(0),
});


import type {
  ActivityKindKey,
  AudienceKey,
  CampaignStatusKey,
  ContactSourceKey,
  ContactStatusKey,
  EventStatusKey,
  EventTarget,
  GuestCounts,
  GuestStatusKey,
  MessageKindKey,
} from "@/lib/crm/core";

/** Formes JSON échangées entre les routes API et l'interface (dates en ISO). */

export interface ProductDto {
  id: string;
  name: string;
  kind: "PRODUCT" | "SERVICE";
  tagline: string | null;
  description: string | null;
  url: string | null;
  priceNote: string | null;
  siteId: string | null;
  siteName: string | null;
  siteDomain: string | null;
  archived: boolean;
  interestedCount: number;
  eventCount: number;
}

export interface SiteOptionDto {
  id: string;
  name: string;
  domain: string;
}

export interface ContactDto {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  city: string | null;
  country: string | null;
  status: ContactStatusKey;
  source: ContactSourceKey;
  sourceDetail: string | null;
  tags: string[];
  notes: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  lastContactedAt: string | null;
  lostReason: string | null;
  consentAt: string | null;
  optOutAt: string | null;
  archived: boolean;
  productIds: string[];
  eventCount: number;
  score?: {
    score: number;
    tier: "HOT" | "WARM" | "COLD";
    factors: { label: string; points: number }[];
  };
  createdAt: string;
  updatedAt: string;
}

export interface ActivityDto {
  id: string;
  kind: ActivityKindKey;
  summary: string;
  eventId: string | null;
  eventTitle: string | null;
  createdAt: string;
}

export interface ContactParticipationDto {
  guestId: string;
  eventId: string;
  eventTitle: string;
  startsAt: string;
  eventStatus: EventStatusKey;
  status: GuestStatusKey;
  companions: number;
}

export interface MessageDto {
  id: string;
  kind: MessageKindKey;
  subject: string;
  status: "SENT" | "FAILED" | "SIMULATED";
  error: string | null;
  eventTitle: string | null;
  sentAt: string;
}

export interface ContactDetailDto {
  contact: ContactDto;
  activities: ActivityDto[];
  participations: ContactParticipationDto[];
  messages: MessageDto[];
}

export interface ContactListDto {
  contacts: ContactDto[];
  total: number;
  /** Compteurs par étape, sur l'ensemble des prospects non archivés (indépendants des filtres). */
  byStatus: Record<ContactStatusKey, number>;
  tags: string[];
}

export interface EventDto {
  id: string;
  title: string;
  campaignId: string | null;
  campaignName: string | null;
  productId: string;
  productName: string;
  status: EventStatusKey;
  venueName: string;
  venueAddress: string | null;
  city: string | null;
  startsAt: string;
  endsAt: string | null;
  capacity: number | null;
  description: string | null;
  targetNote: string | null;
  target: EventTarget | null;
  counts: GuestCounts;
  /** Invitations réellement envoyées (hors échecs). */
  invitationsSent: number;
}

export interface GuestDto {
  id: string;
  contactId: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  contactStatus: ContactStatusKey;
  optedOut: boolean;
  status: GuestStatusKey;
  companions: number;
  note: string | null;
  invitedAt: string | null;
  respondedAt: string | null;
  attendedAt: string | null;
  remindedAt: string | null;
  /** Lien de réponse personnel, à copier pour une invitation envoyée par WhatsApp ou en main propre. */
  rsvpUrl: string;
  /** Dernier envoi en échec, tant qu'aucun envoi n'a réussi depuis. */
  lastError: string | null;
}

export interface EventDetailDto {
  event: EventDto;
  guests: GuestDto[];
}

export interface EventListDto {
  events: EventDto[];
}

export interface CampaignDto {
  id: string;
  name: string;
  objective: string | null;
  productId: string | null;
  productName: string | null;
  status: CampaignStatusKey;
  startsAt: string | null;
  endsAt: string | null;
  eventCount: number;
  counts: GuestCounts;
}

export interface CampaignDetailDto {
  campaign: CampaignDto;
  events: EventDto[];
}

export interface AudiencePreviewDto {
  /** Prospects qui correspondent aux critères (hors désinscrits et archivés). */
  matching: number;
  withEmail: number;
  /** Déjà sur la liste des invités de l'événement. */
  alreadyGuests: number;
  sample: { id: string; name: string; company: string | null }[];
}

export interface SendResultDto {
  sent: number;
  simulated: number;
  failed: number;
  skippedNoEmail: number;
  skippedOptOut: number;
  /** Ont déjà reçu ce message : ignorés pour ne pas écrire deux fois. */
  skippedAlready: number;
  /** Destinataires restants au-delà du plafond d'un envoi : relancer l'envoi les traite. */
  remaining: number;
  /** L'envoi a été interrompu (échecs consécutifs : problème de compte, pas d'adresse). */
  aborted: boolean;
  firstError: string | null;
  test: boolean;
}

export interface ImportResultDto {
  created: number;
  duplicates: number;
  invalid: { line: number; reason: string }[];
  addedToEvent: number;
}

export interface CrmOverviewDto {
  totals: { contacts: number; open: number; won: number; optedOut: number; newThisWeek: number };
  byStatus: Record<ContactStatusKey, number>;
  bySource: { source: ContactSourceKey; count: number }[];
  followUps: { id: string; name: string; company: string | null; nextAction: string | null; nextActionAt: string; overdue: boolean }[];
  upcomingEvents: EventDto[];
  recentActivity: (ActivityDto & { contactId: string; contactName: string })[];
}

/** Vue publique d'une invitation : le strict nécessaire, rien sur les autres invités. */
export interface RsvpViewDto {
  firstName: string;
  lastName: string | null;
  status: GuestStatusKey;
  companions: number;
  qrCodeDataUrl?: string;
  event: {
    title: string;
    productName: string;
    tagline: string | null;
    description: string | null;
    startsAt: string;
    endsAt: string | null;
    venueName: string;
    venueAddress: string | null;
    city: string | null;
    when: { date: string; time: string };
  };
  /** Plus de réponse possible : événement passé ou annulé. */
  closed: "DONE" | "CANCELLED" | null;
  full: boolean;
  optedOut: boolean;
}

export type { AudienceKey };

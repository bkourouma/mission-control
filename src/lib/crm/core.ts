/**
 * Cœur PUR du CRM et des événements : libellés, étiquettes, comptage de l'entonnoir d'invitation, modèles de messages,
 * fichier calendrier (.ics) et CSV. Aucun accès base ni réseau : testé seul (core.test.ts), utilisable côté navigateur.
 */

// ── Prospects ────────────────────────────────────────────────────────────────

export const CONTACT_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
export type ContactStatusKey = (typeof CONTACT_STATUSES)[number];

export const STATUS_LABEL: Record<ContactStatusKey, string> = {
  NEW: "Nouveau",
  CONTACTED: "Contacté",
  QUALIFIED: "Qualifié",
  PROPOSAL: "Proposition",
  NEGOTIATION: "Négociation",
  WON: "Client",
  LOST: "Perdu",
};

/** Étapes encore « ouvertes » : le prospect est dans l'entonnoir (ni client, ni perdu). */
export const OPEN_STATUSES: ContactStatusKey[] = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "NEGOTIATION"];

export const CONTACT_SOURCES = ["EVENT", "WEBSITE", "REFERRAL", "SOCIAL", "PHONE", "EMAIL", "IMPORT", "OTHER"] as const;
export type ContactSourceKey = (typeof CONTACT_SOURCES)[number];

export const SOURCE_LABEL: Record<ContactSourceKey, string> = {
  EVENT: "Événement",
  WEBSITE: "Site web",
  REFERRAL: "Recommandation",
  SOCIAL: "Réseaux sociaux",
  PHONE: "Téléphone",
  EMAIL: "E-mail",
  IMPORT: "Import",
  OTHER: "Autre",
};

export const ACTIVITY_KINDS = ["NOTE", "CALL", "EMAIL", "MEETING", "STATUS_CHANGE", "INVITATION", "RSVP", "ATTENDANCE"] as const;
export type ActivityKindKey = (typeof ACTIVITY_KINDS)[number];
/** Ce que l'utilisateur peut consigner à la main (le reste est écrit par le système). */
export const MANUAL_ACTIVITY_KINDS = ["NOTE", "CALL", "EMAIL", "MEETING"] as const;
export const ACTIVITY_LABEL: Record<ActivityKindKey, string> = {
  NOTE: "Note",
  CALL: "Appel",
  EMAIL: "E-mail",
  MEETING: "Rendez-vous",
  STATUS_CHANGE: "Changement d'étape",
  INVITATION: "Invitation",
  RSVP: "Réponse",
  ATTENDANCE: "Présence",
};

export const fullName = (c: { firstName: string; lastName?: string | null }) => [c.firstName, c.lastName].filter(Boolean).join(" ");

/**
 * Étiquettes : stockées « ,a,b, » (virgules aux deux bouts) pour qu'une recherche `contains: ",a,"` trouve exactement « a »
 * et jamais « ab ». Minuscules, sans doublon, 20 au plus, 30 caractères chacune.
 */
export function normalizeTags(input: string | readonly string[] | null | undefined): string {
  const raw = typeof input === "string" ? input.split(/[,;]/) : [...(input ?? [])];
  const seen = new Set<string>();
  for (const t of raw) {
    const tag = t.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30);
    if (tag) seen.add(tag);
    if (seen.size >= 20) break;
  }
  return seen.size ? `,${[...seen].join(",")},` : "";
}
export const parseTags = (stored: string | null | undefined): string[] => (stored ?? "").split(",").filter(Boolean);
/** Motif de recherche d'une étiquette précise dans la colonne stockée. */
export const tagNeedle = (tag: string) => `,${tag.trim().toLowerCase()},`;

// ── Événements & invitations ─────────────────────────────────────────────────

export const EVENT_STATUSES = ["DRAFT", "OPEN", "DONE", "CANCELLED"] as const;
export type EventStatusKey = (typeof EVENT_STATUSES)[number];
export const EVENT_STATUS_LABEL: Record<EventStatusKey, string> = { DRAFT: "Brouillon", OPEN: "Invitations ouvertes", DONE: "Terminé", CANCELLED: "Annulé" };

export const CAMPAIGN_STATUSES = ["DRAFT", "ACTIVE", "DONE", "ARCHIVED"] as const;
export type CampaignStatusKey = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatusKey, string> = { DRAFT: "Brouillon", ACTIVE: "En cours", DONE: "Terminée", ARCHIVED: "Archivée" };

export const GUEST_STATUSES = ["TARGETED", "INVITED", "ACCEPTED", "MAYBE", "DECLINED", "ATTENDED", "NO_SHOW"] as const;
export type GuestStatusKey = (typeof GUEST_STATUSES)[number];
export const GUEST_STATUS_LABEL: Record<GuestStatusKey, string> = {
  TARGETED: "Ciblé",
  INVITED: "Invité",
  ACCEPTED: "Confirmé",
  MAYBE: "Peut-être",
  DECLINED: "Décliné",
  ATTENDED: "Présent",
  NO_SHOW: "Absent",
};

export const MESSAGE_KINDS = ["INVITATION", "REMINDER", "THANKS", "FOLLOWUP"] as const;
export type MessageKindKey = (typeof MESSAGE_KINDS)[number];
export const MESSAGE_KIND_LABEL: Record<MessageKindKey, string> = { INVITATION: "Invitation", REMINDER: "Rappel", THANKS: "Remerciement", FOLLOWUP: "Relance après absence" };

/** À qui s'adresse un envoi : chaque public correspond à des états d'invité. */
export const AUDIENCES = ["TARGETED", "PENDING", "CONFIRMED", "ATTENDED", "NO_SHOW"] as const;
export type AudienceKey = (typeof AUDIENCES)[number];
export const AUDIENCE_STATUSES: Record<AudienceKey, GuestStatusKey[]> = {
  TARGETED: ["TARGETED"], // pas encore invités
  PENDING: ["INVITED"], // invités, sans réponse
  CONFIRMED: ["ACCEPTED", "MAYBE"],
  ATTENDED: ["ATTENDED"],
  NO_SHOW: ["NO_SHOW"],
};
export const AUDIENCE_LABEL: Record<AudienceKey, string> = {
  TARGETED: "Ciblés, pas encore invités",
  PENDING: "Invités sans réponse",
  CONFIRMED: "Confirmés et « peut-être »",
  ATTENDED: "Présents",
  NO_SHOW: "Absents",
};
/** Public proposé d'office pour chaque type de message. */
export const DEFAULT_AUDIENCE: Record<MessageKindKey, AudienceKey> = { INVITATION: "TARGETED", REMINDER: "CONFIRMED", THANKS: "ATTENDED", FOLLOWUP: "NO_SHOW" };

/** Critères de ciblage mémorisés dans l'événement. Tous facultatifs ; ils se cumulent (ET), les listes s'additionnent (OU). */
export interface EventTarget {
  statuses?: ContactStatusKey[];
  sources?: ContactSourceKey[];
  tags?: string[];
  cities?: string[];
  productIds?: string[];
  companyContains?: string;
  jobTitleContains?: string;
}

export const isEmptyTarget = (t: EventTarget | null | undefined): boolean =>
  !t || !(t.statuses?.length || t.sources?.length || t.tags?.length || t.cities?.length || t.productIds?.length || t.companyContains?.trim() || t.jobTitleContains?.trim());

export function parseTarget(json: string | null | undefined): EventTarget | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === "object" ? (v as EventTarget) : null;
  } catch {
    return null;
  }
}

export interface GuestCounts {
  total: number;
  targeted: number;
  invited: number;
  accepted: number;
  maybe: number;
  declined: number;
  attended: number;
  noShow: number;
  /** Invités qui n'ont pas encore répondu. */
  awaiting: number;
  /** Personnes attendues : confirmés + leurs accompagnants (les « peut-être » ne comptent pas). */
  headcount: number;
  /** Personnes réellement venues (présents + accompagnants). */
  present: number;
  /** Invités qui ont dit oui, sur ceux qui ont été invités (0-1). */
  acceptanceRate: number;
  /** Présents sur confirmés, quand l'événement est passé (0-1). */
  showRate: number;
}

/** Entonnoir d'un événement (ou d'une campagne) à partir de la liste de ses invités. */
export function guestCounts(guests: readonly { status: GuestStatusKey; companions: number }[]): GuestCounts {
  const c = { total: guests.length, targeted: 0, invited: 0, accepted: 0, maybe: 0, declined: 0, attended: 0, noShow: 0, headcount: 0, present: 0 };
  for (const g of guests) {
    if (g.status === "TARGETED") c.targeted++;
    else if (g.status === "INVITED") c.invited++;
    else if (g.status === "ACCEPTED") (c.accepted++, (c.headcount += 1 + g.companions));
    else if (g.status === "MAYBE") c.maybe++;
    else if (g.status === "DECLINED") c.declined++;
    else if (g.status === "ATTENDED") (c.attended++, (c.present += 1 + g.companions), (c.headcount += 1 + g.companions));
    else if (g.status === "NO_SHOW") c.noShow++;
  }
  const invitedEver = c.total - c.targeted;
  const said = c.accepted + c.attended + c.noShow; // un absent ou un présent avait d'abord accepté (ou a été enregistré sur place)
  const showBase = c.attended + c.noShow;
  return {
    ...c,
    awaiting: c.invited,
    acceptanceRate: invitedEver > 0 ? Math.min(1, said / invitedEver) : 0,
    showRate: showBase > 0 ? c.attended / showBase : 0,
  };
}

// ── Messages ─────────────────────────────────────────────────────────────────

export type TemplateVars = Record<string, string>;

/** Remplace `{{variable}}`. Une variable inconnue est laissée telle quelle (l'erreur se voit à l'aperçu au lieu de partir vide). */
export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole, key: string) => (key.toLowerCase() in vars ? vars[key.toLowerCase()] : whole));
}

export const TEMPLATE_VARIABLES: { name: string; label: string }[] = [
  { name: "prenom", label: "Prénom" },
  { name: "nom", label: "Nom" },
  { name: "entreprise", label: "Entreprise" },
  { name: "evenement", label: "Titre de l'événement" },
  { name: "produit", label: "Produit ou service" },
  { name: "date", label: "Date" },
  { name: "heure", label: "Heure" },
  { name: "lieu", label: "Lieu" },
  { name: "adresse", label: "Adresse" },
  { name: "lien", label: "Lien de réponse personnel" },
];

export const DEFAULT_TEMPLATES: Record<MessageKindKey, { subject: string; body: string }> = {
  INVITATION: {
    subject: "Invitation — {{evenement}}, le {{date}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "J'ai le plaisir de vous inviter à « {{evenement}} », consacré à {{produit}}.",
      "",
      "Date : {{date}} à {{heure}}",
      "Lieu : {{lieu}}",
      "",
      "Pouvez-vous nous dire en un clic si vous serez des nôtres ? Votre lien personnel :",
      "{{lien}}",
      "",
      "Au plaisir de vous y retrouver,",
    ].join("\n"),
  },
  REMINDER: {
    subject: "Rappel — {{evenement}}, {{date}} à {{heure}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Petit rappel : « {{evenement}} » a lieu le {{date}} à {{heure}}, {{lieu}}.",
      "",
      "Un changement ? Vous pouvez mettre à jour votre réponse ici :",
      "{{lien}}",
      "",
      "À très bientôt,",
    ].join("\n"),
  },
  THANKS: {
    subject: "Merci d'être venu — {{evenement}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Merci d'avoir pris le temps de participer à « {{evenement}} ». C'était un plaisir d'échanger avec vous autour de {{produit}}.",
      "",
      "Si vous souhaitez aller plus loin, répondez simplement à ce message : nous reviendrons vers vous rapidement.",
      "",
      "Bien cordialement,",
    ].join("\n"),
  },
  FOLLOWUP: {
    subject: "Vous nous avez manqué — {{evenement}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Nous avons regretté votre absence à « {{evenement}} ». Si {{produit}} vous intéresse toujours, je peux vous présenter l'essentiel en quelques minutes par téléphone ou lors de notre prochain rendez-vous.",
      "",
      "Dites-moi ce qui vous arrangerait.",
      "",
      "Bien cordialement,",
    ].join("\n"),
  },
};

/** « samedi 12 décembre 2026 » et « 18h30 », dans le fuseau de l'événement (le serveur peut tourner en UTC). */
export function formatEventWhen(iso: string | Date, timeZone: string): { date: string; time: string } {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const date = new Intl.DateTimeFormat("fr-FR", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  const [h, m] = new Intl.DateTimeFormat("fr-FR", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":");
  return { date, time: m === "00" ? `${Number(h)}h` : `${Number(h)}h${m}` };
}

// ── Calendrier (.ics) ────────────────────────────────────────────────────────

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
const icsStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Plie une ligne à 75 caractères, comme l'exige la norme. */
function icsFold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

export function buildIcs(e: { uid: string; title: string; description?: string | null; location?: string | null; start: Date; end?: Date | null; url?: string | null; now?: Date }): string {
  const end = e.end ?? new Date(e.start.getTime() + 2 * 3_600_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Mission Control//Evenements//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.uid}@mission-control`,
    `DTSTAMP:${icsStamp(e.now ?? new Date())}`,
    `DTSTART:${icsStamp(e.start)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(icsFold).join("\r\n")}\r\n`;
}

// ── CSV ──────────────────────────────────────────────────────────────────────

/** Neutralise l'injection de formules (=, +, -, @) à l'ouverture dans un tableur, puis protège les séparateurs. */
export function csvCell(value: string | number | null | undefined): string {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** Séparateur « ; » et BOM : s'ouvre correctement dans Excel en français. */
export const toCsv = (rows: (string | number | null | undefined)[][]): string => `\uFEFF${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}\r\n`;

/** Lit un CSV collé ou téléversé ; devine le séparateur (« ; », « , » ou tabulation) sur la première ligne. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = ([";", "\t", ","] as const).map((d) => ({ d, n: first.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') (cell += '"', i++);
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

export interface ImportedContact {
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
  company?: string;
  jobTitle?: string;
  city?: string;
  country?: string;
  tags?: string;
  notes?: string;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[_-]+/g, " ").trim();
const HEADERS: Record<string, string[]> = {
  firstName: ["prenom", "firstname", "first name", "given name"],
  lastName: ["nom", "nom de famille", "lastname", "last name", "surname", "family name"],
  fullName: ["nom complet", "nom et prenom", "name", "full name", "contact"],
  email: ["email", "e mail", "mail", "courriel", "adresse email", "adresse mail"],
  phone: ["telephone", "tel", "phone", "mobile", "portable", "whatsapp", "numero"],
  company: ["entreprise", "societe", "company", "organisation", "organization"],
  jobTitle: ["poste", "fonction", "titre", "job", "job title", "title"],
  city: ["ville", "city"],
  country: ["pays", "country"],
  tags: ["tags", "etiquettes", "etiquette", "tag"],
  notes: ["notes", "note", "commentaire", "commentaires"],
};

export interface ParsedImport {
  rows: { line: number; contact: ImportedContact | null; error?: string }[];
  /** Colonnes reconnues, pour l'aperçu. */
  recognized: string[];
  unrecognized: string[];
}

/** Transforme un CSV (première ligne = en-têtes) en prospects. Une ligne sans prénom ni e-mail est signalée, pas importée. */
export function parseContactsCsv(text: string): ParsedImport {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], recognized: [], unrecognized: [] };
  const headers = table[0].map(norm);
  const index: Record<string, number> = {};
  const recognized: string[] = [];
  const unrecognized: string[] = [];
  headers.forEach((h, i) => {
    const field = Object.keys(HEADERS).find((f) => HEADERS[f].includes(h));
    if (field && !(field in index)) (index[field] = i, recognized.push(table[0][i].trim()));
    else if (h) unrecognized.push(table[0][i].trim());
  });
  const get = (r: string[], f: string) => (f in index ? (r[index[f]] ?? "").trim() : "");
  const rows = table.slice(1).map((r, i) => {
    const line = i + 2;
    let firstName = get(r, "firstName");
    let lastName = get(r, "lastName");
    const full = get(r, "fullName");
    if (!firstName && full) {
      const parts = full.split(/\s+/);
      firstName = parts[0];
      lastName = lastName || parts.slice(1).join(" ");
    }
    const email = get(r, "email").toLowerCase();
    if (email && !EMAIL_RE.test(email)) return { line, contact: null, error: `adresse invalide « ${email} »` };
    if (!firstName && !email) return { line, contact: null, error: "ni prénom ni e-mail" };
    const contact: ImportedContact = { firstName: firstName || (email.split("@")[0] ?? email) };
    for (const [k, v] of [["lastName", lastName], ["email", email], ["phone", get(r, "phone")], ["company", get(r, "company")], ["jobTitle", get(r, "jobTitle")], ["city", get(r, "city")], ["country", get(r, "country")], ["tags", get(r, "tags")], ["notes", get(r, "notes")]] as const) {
      if (v) contact[k] = v;
    }
    return { line, contact };
  });
  return { rows, recognized, unrecognized };
}

export const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

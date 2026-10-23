/**
 * Logique pure de la liste des rapports : formatage de l'échéance, libellés de comptage, choix de modèle et validation de la création.
 */
import {
  MAX_REPORTS_PER_SITE,
  READY_TEMPLATE_IDS,
  REPORT_SCHEDULE_LABELS,
  REPORT_TEMPLATES,
  REPORT_TEMPLATE_LABELS,
  reportCreateSchema,
  type ReportCreate,
  type ReportTemplateId,
} from "@/lib/seo/reports/types";

export const NO_SCHEDULE_TEXT = "Pas d'envoi planifié";

/** « lundi 5 octobre 2026 à 07 h 00 » (heure locale de l'appareil) ; « Pas d'envoi planifié » sans échéance ou si le texte est illisible. */
export function formatDueAt(iso: string | null | undefined): string {
  if (!iso) return NO_SCHEDULE_TEXT;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return NO_SCHEDULE_TEXT;
  return formatInstant(date);
}

/** Instant au format « lundi 5 octobre 2026 à 07 h 00 ». */
export function formatInstant(date: Date): string {
  const day = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${day} à ${hh} h ${mm}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export const blocksLabel = (n: number) => plural(n, "bloc", "blocs");
export const recipientsLabel = (n: number) => (n === 0 ? "Aucun destinataire" : plural(n, "destinataire", "destinataires"));
export const autoSendLabel = (autoSend: boolean) => (autoSend ? "Oui" : "Non");

/** Compteur « 3 sur 20 rapports ». */
export function quotaLabel(count: number): string {
  return `${count} sur ${MAX_REPORTS_PER_SITE} rapports`;
}

/** Vrai tant que la limite par site n'est pas atteinte. */
export function canCreateMore(count: number): boolean {
  return count < MAX_REPORTS_PER_SITE;
}

export const QUOTA_REACHED_TEXT = `Vous avez atteint la limite de ${MAX_REPORTS_PER_SITE} rapports pour ce site. Supprimez un rapport dont vous n'avez plus besoin pour en créer un nouveau.`;

export interface TemplateChoice {
  id: ReportTemplateId;
  name: string;
  description: string;
  /** Rythme proposé (texte), vide pour le rapport personnalisé. */
  scheduleText: string;
}

/** Les 5 modèles prêts puis le rapport personnalisé, dans l'ordre d'affichage. */
export const TEMPLATE_CHOICES: readonly TemplateChoice[] = [
  ...READY_TEMPLATE_IDS.map((id) => ({
    id,
    name: REPORT_TEMPLATES[id].name,
    description: REPORT_TEMPLATES[id].description,
    scheduleText: REPORT_SCHEDULE_LABELS[REPORT_TEMPLATES[id].schedule],
  })),
  {
    id: "custom" as const,
    name: REPORT_TEMPLATE_LABELS.custom,
    description: "Un rapport vide : vous choisissez vous-même chaque bloc, de la mise en page aux données.",
    scheduleText: REPORT_SCHEDULE_LABELS.none,
  },
];

export const DEFAULT_TEMPLATE: ReportTemplateId = "monthly";

/** Nom proposé quand on choisit un modèle. */
export function defaultNameFor(template: ReportTemplateId): string {
  return REPORT_TEMPLATE_LABELS[template];
}

export interface CreateDraft {
  template: ReportTemplateId;
  name: string;
  /** Vrai dès que l'utilisateur a modifié le nom lui-même : un changement de modèle ne l'écrase alors plus. */
  nameTouched: boolean;
}

export function initialCreateDraft(): CreateDraft {
  return { template: DEFAULT_TEMPLATE, name: defaultNameFor(DEFAULT_TEMPLATE), nameTouched: false };
}

export function selectTemplate(draft: CreateDraft, template: ReportTemplateId): CreateDraft {
  return { ...draft, template, name: draft.nameTouched ? draft.name : defaultNameFor(template) };
}

export function editName(draft: CreateDraft, name: string): CreateDraft {
  return { ...draft, name, nameTouched: true };
}

export type CreateValidation = { ok: true; input: ReportCreate } | { ok: false; message: string };

/** Valide le nom (1 à 120 caractères) avec le schéma du contrat et prépare la demande de création. */
export function validateCreate(draft: Pick<CreateDraft, "name" | "template">): CreateValidation {
  const parsed = reportCreateSchema.safeParse({ name: draft.name, template: draft.template });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Demande invalide." };
  // Seuls le nom et le modèle sont envoyés : le serveur applique le rythme, la période et les blocs du modèle.
  return { ok: true, input: { name: parsed.data.name, template: parsed.data.template, recipients: [], autoSend: true } };
}

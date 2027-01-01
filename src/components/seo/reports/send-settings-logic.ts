/**
 * Logique pure des réglages d'envoi d'un rapport : destinataires, période suggérée, avertissements, comparaison et validation.
 */
import {
  DEFAULT_PRESET_FOR_SCHEDULE,
  MAX_REPORT_RECIPIENTS,
  REPORT_SCHEDULE_LABELS,
  nextDueAt,
  reportUpdateSchema,
  type PeriodPreset,
  type ReportSchedule,
  type ReportUpdate,
  type SeoReportDto,
} from "@/lib/seo/reports/types";
import { formatInstant } from "./reports-list-logic";

// ─────────────────────────────────────────────────────────────
// Destinataires
// ─────────────────────────────────────────────────────────────

/** Découpe une saisie : une adresse par ligne, ou séparées par des virgules, des points-virgules ou des espaces. Minuscules, sans doublon. */
export function splitAddresses(text: string): string[] {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(parts)];
}

/** Vrai si l'adresse est acceptée par le schéma du contrat. */
export function isValidAddress(address: string): boolean {
  return reportUpdateSchema.safeParse({ recipients: [address] }).success;
}

export interface AddResult {
  /** Liste à conserver (anciens + nouveaux valides, sans doublon, 20 au plus). */
  recipients: string[];
  /** Messages d'erreur, un par adresse invalide puis éventuellement la limite. */
  errors: string[];
  /** Nombre d'adresses effectivement ajoutées. */
  added: number;
}

/** Ajoute les adresses d'une saisie à la liste existante. Une saisie en erreur ajoute quand même les adresses valides. */
export function addRecipients(current: readonly string[], text: string): AddResult {
  const errors: string[] = [];
  const next = [...current];
  let added = 0;
  let overflow = 0;
  for (const address of splitAddresses(text)) {
    if (!isValidAddress(address)) {
      errors.push(`« ${address} » n'est pas une adresse e-mail valide.`);
    } else if (next.includes(address)) {
      continue; // déjà présente : on ignore sans bruit
    } else if (next.length >= MAX_REPORT_RECIPIENTS) {
      overflow++;
    } else {
      next.push(address);
      added++;
    }
  }
  if (overflow > 0) errors.push(`${MAX_REPORT_RECIPIENTS} destinataires au plus : ${overflow} adresse${overflow > 1 ? "s n'ont" : " n'a"} pas été ajoutée${overflow > 1 ? "s" : ""}.`);
  return { recipients: next, errors, added };
}

export function removeRecipient(current: readonly string[], address: string): string[] {
  return current.filter((a) => a !== address);
}

// ─────────────────────────────────────────────────────────────
// Brouillon des réglages
// ─────────────────────────────────────────────────────────────

export interface SendDraft {
  schedule: ReportSchedule;
  periodPreset: PeriodPreset;
  /** Vrai dès que l'utilisateur a choisi la période lui-même : un changement de rythme ne la remplace plus. */
  periodTouched: boolean;
  recipients: string[];
  senderAccountId: string | null;
  autoSend: boolean;
}

export function draftFromReport(report: SeoReportDto): SendDraft {
  return {
    schedule: report.schedule,
    periodPreset: report.periodPreset,
    periodTouched: false,
    recipients: [...report.recipients],
    senderAccountId: report.senderAccountId,
    autoSend: report.autoSend,
  };
}

/** Période à proposer quand le rythme change : celle du rythme, sauf si l'utilisateur a déjà choisi la sienne. */
export function suggestPeriod(schedule: ReportSchedule, current: PeriodPreset, touched: boolean): PeriodPreset {
  return touched ? current : DEFAULT_PRESET_FOR_SCHEDULE[schedule];
}

export function changeSchedule(draft: SendDraft, schedule: ReportSchedule): SendDraft {
  return { ...draft, schedule, periodPreset: suggestPeriod(schedule, draft.periodPreset, draft.periodTouched) };
}

export function changePeriod(draft: SendDraft, periodPreset: PeriodPreset): SendDraft {
  return { ...draft, periodPreset, periodTouched: true };
}

/** Vrai si un réglage diffère du rapport enregistré (l'ordre des destinataires compte peu : on compare en ensemble). */
export function isDirty(report: SeoReportDto, draft: SendDraft): boolean {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  return (
    draft.schedule !== report.schedule ||
    draft.periodPreset !== report.periodPreset ||
    draft.senderAccountId !== report.senderAccountId ||
    draft.autoSend !== report.autoSend ||
    !same(draft.recipients, report.recipients)
  );
}

export function buildUpdate(draft: SendDraft): ReportUpdate {
  return {
    schedule: draft.schedule,
    periodPreset: draft.periodPreset,
    recipients: draft.recipients,
    senderAccountId: draft.senderAccountId,
    autoSend: draft.autoSend,
  };
}

export type UpdateValidation = { ok: true; update: ReportUpdate } | { ok: false; message: string };

export function validateUpdate(draft: SendDraft): UpdateValidation {
  const parsed = reportUpdateSchema.safeParse(buildUpdate(draft));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Réglages invalides." };
  return { ok: true, update: parsed.data };
}

// ─────────────────────────────────────────────────────────────
// Échéance et avertissements
// ─────────────────────────────────────────────────────────────

/** « Prochaine production : lundi 5 octobre 2026 à 07 h 00 », ou « Aucune production planifiée. » */
export function nextProductionText(schedule: ReportSchedule, now: Date): string {
  const due = nextDueAt(schedule, now);
  return due ? `Prochaine production : ${formatInstant(due)}` : "Aucune production planifiée : le rapport ne sera produit que sur demande.";
}

/** Avertissements quand un rythme est choisi mais qu'il manque de quoi envoyer. */
export function sendWarnings(draft: Pick<SendDraft, "schedule" | "recipients" | "senderAccountId" | "autoSend">): string[] {
  if (draft.schedule === "none") return [];
  const out: string[] = [];
  if (draft.recipients.length === 0) out.push("Aucun destinataire : le rapport sera produit mais personne ne le recevra. Ajoutez au moins une adresse.");
  if (!draft.senderAccountId) out.push("Aucun compte expéditeur : le rapport ne pourra pas partir par e-mail. Choisissez un compte.");
  return out;
}

/**
 * Ce que feront les réglages affichés, en toutes lettres. Reflète le worker : seuls les rapports produits au calendrier
 * peuvent partir seuls (jamais ceux produits à la main), y compris ceux de moins de 3 jours encore en attente.
 */
export function sendEffect(draft: Pick<SendDraft, "schedule" | "recipients" | "senderAccountId" | "autoSend">, senderLabel: string | null): string[] {
  if (draft.schedule === "none") {
    return ["Aucun nouveau rapport n'est produit. Un rapport déjà en attente peut encore partir tant que l'envoi automatique est activé.", "Vous produisez puis envoyez le rapport à la main, depuis l'onglet Historique."];
  }
  const when = `au rythme « ${REPORT_SCHEDULE_LABELS[draft.schedule]} »`;
  if (!draft.autoSend) {
    return [`Le rapport est produit ${when}, mais il n'est pas envoyé tout seul.`, "Il attend que vous l'envoyiez depuis l'onglet Historique."];
  }
  if (draft.recipients.length === 0 || !draft.senderAccountId) {
    return ["Envoi automatique activé, mais rien ne partira tant qu'il manque un destinataire ou un compte expéditeur."];
  }
  return [
    `Le rapport est produit ${when} puis envoyé par e-mail, sans autre validation.`,
    `Destinataires : ${draft.recipients.join(", ")}.`,
    `Expéditeur : ${senderLabel ?? "le compte choisi"}.`,
    "Un rapport déjà produit au calendrier depuis moins de 3 jours et pas encore envoyé partira aussi, dans les minutes qui suivent.",
    "Un rapport produit à la main n'est pas envoyé tout seul.",
  ];
}

/** Libellé d'un compte : « Libellé (adresse) ». */
export function senderOptionLabel(account: { label: string; email: string }): string {
  return `${account.label} (${account.email})`;
}

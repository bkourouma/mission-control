/**
 * Logique pure de l'historique des rapports produits : libellés de dates, taille du PDF, règles « résumé modifiable »
 * et « envoi possible », tri et remplacement local d'une ligne.
 */
import { texteSansReglage } from "@/components/seo/superviseur/messages-lisibles";
import { SUMMARY_MAX_CHARS, type ReportRunStatus, type SeoReportDto, type SeoReportRunDto } from "@/lib/seo/reports/types";

const NBSP = /[  ]/g;

/** Jour AAAA-MM-JJ → « 1 septembre » (sans l'année) ; lu en UTC, aucun décalage de fuseau. */
const DAY_MONTH = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long" });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

function parseDay(day: string): Date | null {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Période en toutes lettres : « du 1 septembre au 30 septembre 2026 » ; si l'année change, elle figure des deux côtés ;
 * un seul jour : « le 12 octobre 2026 ».
 */
export function formatRunPeriod(start: string, end: string): string {
  const a = parseDay(start);
  const b = parseDay(end);
  if (!a || !b) return "Période inconnue";
  if (start === end) return `le ${DAY_MONTH_YEAR.format(a)}`.replace(NBSP, " ");
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  const from = sameYear ? DAY_MONTH.format(a) : DAY_MONTH_YEAR.format(a);
  return `du ${from} au ${DAY_MONTH_YEAR.format(b)}`.replace(NBSP, " ");
}

/** Instant ISO → « 12 octobre 2026 » (jour UTC) ; « — » si illisible. */
export function formatRunDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : DAY_MONTH_YEAR.format(d).replace(NBSP, " ");
}

/** « Produit le … » ; « Envoyé le … » seulement si la date existe. */
export function productionText(run: Pick<SeoReportRunDto, "createdAt">): string {
  return `Produit le ${formatRunDate(run.createdAt)}`;
}
export function sentText(run: Pick<SeoReportRunDto, "sentAt">): string | null {
  return run.sentAt ? `Envoyé le ${formatRunDate(run.sentAt)}` : null;
}

/** Taille d'un PDF : « 180 Ko » (1 Ko = 1 024 octets, au moins 1 Ko), « 1,2 Mo » au-delà d'un Mo ; null sans taille. */
export function formatPdfSize(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes >= 1024 * 1024) {
    const mo = Math.round((bytes / (1024 * 1024)) * 10) / 10;
    return `${String(mo).replace(".", ",")} Mo`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

/** Message d'échec affichable : les noms de réglages techniques du serveur sont remplacés par qui doit agir. */
export function readableError(message: string): string {
  return texteSansReglage(message.replace(/\(variable [A-Z0-9_]+\)/g, "(à régler par la personne qui installe l'application)"));
}

/** Le résumé est modifiable tant que le rapport n'est pas envoyé (brouillon, prêt et échec compris). */
export function isSummaryEditable(status: ReportRunStatus): boolean {
  return status !== "SENT";
}

/** Le bouton « Envoyer » existe pour les rapports non envoyés. */
export function canOfferSend(status: ReportRunStatus): boolean {
  return status !== "SENT";
}

/** Motif pour lequel l'envoi est bloqué, ou null s'il est possible. */
export function sendBlockReason(report: Pick<SeoReportDto, "recipients" | "senderAccountId">, run: Pick<SeoReportRunDto, "status">): string | null {
  if (run.status === "SENT") return "Ce rapport est déjà envoyé.";
  if (report.recipients.length === 0) return "Ajoutez au moins un destinataire dans les réglages d'envoi pour pouvoir envoyer ce rapport.";
  if (!report.senderAccountId) return "Choisissez un compte expéditeur dans les réglages d'envoi pour pouvoir envoyer ce rapport.";
  return null;
}

/** Contrôle d'un résumé saisi : message en français, ou null s'il est valide (non vide, 2 000 caractères au plus). */
export function validateSummaryText(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "Le résumé est vide.";
  if (trimmed.length > SUMMARY_MAX_CHARS) return `Le résumé est trop long (${SUMMARY_MAX_CHARS} caractères au plus).`;
  return null;
}

/** Compteur de caractères : « 123 / 2 000 ». */
export function summaryCounter(text: string): string {
  return `${text.length.toLocaleString("fr-FR").replace(NBSP, " ")} / ${SUMMARY_MAX_CHARS.toLocaleString("fr-FR").replace(NBSP, " ")}`;
}

/** Du plus récent au plus ancien (date de production, puis période) ; ne modifie pas la liste reçue. */
export function sortRuns(runs: readonly SeoReportRunDto[]): SeoReportRunDto[] {
  return [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.periodEnd.localeCompare(a.periodEnd));
}

/** Remplace la ligne de même identifiant, ou ajoute le rapport en tête s'il est nouveau ; la liste reste triée. */
export function upsertRun(runs: readonly SeoReportRunDto[], run: SeoReportRunDto): SeoReportRunDto[] {
  const exists = runs.some((r) => r.id === run.id);
  return sortRuns(exists ? runs.map((r) => (r.id === run.id ? run : r)) : [run, ...runs]);
}

/** Lignes du résumé affichées telles quelles (retours à la ligne conservés), sans ligne vide en fin de texte. */
export function summaryLines(summary: string): string[] {
  return summary.replace(/\r\n?/g, "\n").trimEnd().split("\n");
}

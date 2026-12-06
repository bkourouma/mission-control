/**
 * Bilan de lecture du top 10 d'un brief : état de chaque adresse (lue, écartée, en échec), résumé en français et avertissement
 * « Brief fragile ». Fichier pur (aucun import serveur) : utilisé par le serveur pour construire le bilan et par l'écran pour l'afficher.
 */
import { WORDS_PER_OUTLINE_ITEM, type BriefPageIssue, type BriefPageState, type BriefReading } from "./types";

/** En dessous de ce nombre de pages retenues, le brief est « fragile » : avertissement, pondérations atténuées, longueur prudente. */
export const BRIEF_MIN_RELIABLE_PAGES = 3;

const nf = new Intl.NumberFormat("fr-FR");

/**
 * Nature d'un échec de lecture d'après la raison donnée par le lecteur de pages (`page-reader.ts`) : refus du site (401, 403, 429, 451),
 * délai, autre statut d'erreur, page non HTML, page sans texte, site injoignable (nom, connexion, certificat), adresse refusée par la
 * garde de lecture. Toute autre raison : « other ».
 */
export function classifyReadFailure(reason: string): BriefPageIssue {
  const text = (reason ?? "").toLowerCase();
  const status = /statut (\d{3})/.exec(text)?.[1] ?? /\b(\d{3})\b/.exec(text)?.[1] ?? null;
  if (status && ["401", "403", "407", "429", "451"].includes(status)) return "refused";
  if (/délai|delai|n'a pas répondu à temps/.test(text)) return "timeout";
  if (status && /^[45]\d\d$/.test(status)) return "http_error";
  if (/non html/.test(text)) return "not_html";
  if (/sans texte/.test(text)) return "no_text";
  if (/adresse refusée|adresse refusee|port refusé|redirection|lecture refusée/.test(text)) return "rejected";
  if (/introuvable|connexion|certificat|https invalide|injoignable|interrompue|réseau|reseau/.test(text)) return "unreachable";
  return "other";
}

/** Libellé au pluriel ou au singulier d'une nature d'échec, pour « 5 refusées par le site ». */
function issueText(issue: BriefPageIssue, count: number): string {
  const s = count > 1 ? "s" : "";
  switch (issue) {
    case "refused":
      return `refusée${s} par le site`;
    case "timeout":
      return "hors délai";
    case "http_error":
      return `en erreur`;
    case "not_html":
      return "non HTML (PDF, document…)";
    case "no_text":
      return "sans texte exploitable";
    case "unreachable":
      return `injoignable${s}`;
    case "rejected":
      return `refusée${s} par la garde de lecture`;
    case "off_topic":
      return `lue${s} mais écartée${s} (hors sujet)`;
    case "own_site":
      return `ignorée${s} (votre site)`;
    default:
      return `illisible${s}`;
  }
}

/** Libellé court d'une nature d'échec (badge d'une adresse). */
export function issueLabel(issue: BriefPageIssue | undefined): string {
  switch (issue) {
    case "refused":
      return "Refusée par le site";
    case "timeout":
      return "Hors délai";
    case "http_error":
      return "En erreur";
    case "not_html":
      return "Non HTML";
    case "no_text":
      return "Sans texte exploitable";
    case "unreachable":
      return "Injoignable";
    case "rejected":
      return "Refusée par la garde de lecture";
    case "off_topic":
      return "Hors sujet";
    case "own_site":
      return "Votre site";
    default:
      return "Illisible";
  }
}

/** Libellé du statut d'une adresse. */
export function pageStatusLabel(page: Pick<BriefPageState, "status" | "issue">): string {
  if (page.status === "read") return "Lue";
  return issueLabel(page.issue ?? (page.status === "off_topic" ? "off_topic" : page.status === "skipped" ? "own_site" : "other"));
}

/** Ordre d'affichage des natures dans le résumé. */
const ISSUE_ORDER: readonly BriefPageIssue[] = ["refused", "timeout", "http_error", "unreachable", "no_text", "not_html", "rejected", "other", "off_topic", "own_site"];

/** Nombre de pages lues et retenues. */
export function readCount(reading: Pick<BriefReading, "pages">): number {
  return reading.pages.filter((p) => p.status === "read").length;
}

/**
 * « 1 page lue sur 9 : 5 refusées par le site, 3 hors délai ». « Lue » ne compte que les pages retenues (une page lue mais hors sujet
 * figure dans le détail). Les adresses du site lui-même ne comptent pas dans le total, mais apparaissent dans le détail.
 * Sans aucune adresse : « Aucun résultat organique relevé ».
 */
export function readingSummary(reading: Pick<BriefReading, "pages">): string {
  const considered = reading.pages.filter((p) => p.status !== "skipped");
  const read = considered.filter((p) => p.status === "read").length;
  if (reading.pages.length === 0) return "Aucun résultat organique relevé";
  const counts = new Map<BriefPageIssue, number>();
  for (const p of reading.pages) {
    if (p.status === "read") continue;
    const issue = p.issue ?? (p.status === "off_topic" ? "off_topic" : p.status === "skipped" ? "own_site" : "other");
    counts.set(issue, (counts.get(issue) ?? 0) + 1);
  }
  const head = `${nf.format(read)} page${read > 1 ? "s" : ""} lue${read > 1 ? "s" : ""} sur ${nf.format(considered.length)}`;
  const details = ISSUE_ORDER.filter((issue) => counts.has(issue)).map((issue) => `${nf.format(counts.get(issue)!)} ${issueText(issue, counts.get(issue)!)}`);
  return details.length ? `${head} : ${details.join(", ")}` : head;
}

/** Avertissement à afficher en tête du brief, ou null quand le brief repose sur assez de pages. */
export function fragileMessage(reading: Pick<BriefReading, "pages" | "fragile" | "prudentWordCount" | "wordCountFromOutline"> | undefined | null): string | null {
  if (!reading || !reading.fragile) return null;
  const read = readCount(reading);
  const base =
    read === 0
      ? "Brief fragile : aucune page du top 10 n'a été retenue."
      : `Brief fragile : ${read === 1 ? "une seule page retenue" : `${nf.format(read)} pages retenues seulement`} (${readingSummary(reading)}).`;
  const length = !reading.prudentWordCount
    ? ""
    : reading.wordCountFromOutline
      ? ` La longueur est une fourchette prudente, pas une mesure du top 10 : la cible suit le plan proposé (environ ${WORDS_PER_OUTLINE_ITEM} mots par intertitre).`
      : " La longueur est une fourchette prudente, pas une mesure du top 10.";
  return `${base} Les termes et leurs poids sont peu fiables : relisez le plan et complétez-le avant de rédiger.${length}`;
}

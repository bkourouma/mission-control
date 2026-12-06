/**
 * Textes et corps de requêtes de la gestion des mots-clés : logique PURE (aucun accès réseau), testée dans
 * `keywords-report.test.ts`. Les rapports viennent du SERVEUR (`src/lib/seo/site-keywords.ts`) : l'écran les affiche
 * tels quels, sans les recalculer.
 */
import { normalizeTags } from "@/lib/seo/rank-keywords-import";
import type { AddReport, AdoptReport, GscImportReport, ImportReport } from "@/lib/seo/site-keywords";

/** Valeurs par défaut du serveur pour l'import Search Console (affichées pré-remplies, jamais envoyées telles quelles). */
export const GSC_DEFAULTS = { days: 90, limit: 50, minImpressions: 10 } as const;
/** Bornes acceptées par le serveur (gscImportSchema) ; `maxKeywords` est le plafond réel reçu du serveur. */
export function gscBounds(maxKeywords: number) {
  return {
    days: { min: 1, max: 480 },
    limit: { min: 1, max: maxKeywords },
    minImpressions: { min: 0, max: 1_000_000 },
  } as const;
}

/** Nombre de requêtes « au-delà du plafond » citées, et de lignes ignorées listées. */
export const OVER_LIMIT_SHOWN = 10;
export const IGNORED_SHOWN = 20;

export const NO_GSC_DATA_MESSAGE =
  "Aucune requête Search Console à importer : le site n'a pas de données Search Console, ou ses requêtes sont déjà suivies ou sous le seuil d'impressions.";

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export interface ReportStat {
  key: "added" | "reactivated" | "alreadyTracked" | "overLimit" | "invalid" | "tooShort";
  text: string;
  /** Les lignes « problème » sont mises en avant par l'écran. */
  warning: boolean;
}

/** Lignes non nulles d'un rapport d'ajout, dans l'ordre de lecture. */
export function reportStats(report: AddReport, maxKeywords: number): ReportStat[] {
  const stats: ReportStat[] = [];
  if (report.added > 0) stats.push({ key: "added", text: `${plural(report.added, "ajouté", "ajoutés")} au suivi`, warning: false });
  if (report.reactivated > 0) stats.push({ key: "reactivated", text: `${report.reactivated} remis en suivi (déjà connus)`, warning: false });
  if (report.alreadyTracked > 0) stats.push({ key: "alreadyTracked", text: plural(report.alreadyTracked, "déjà suivi", "déjà suivis"), warning: false });
  if (report.overLimit.length > 0) {
    stats.push({
      key: "overLimit",
      text: `${plural(report.overLimit.length, "non ajouté", "non ajoutés")} : au-delà du plafond de ${maxKeywords} mots-clés suivis`,
      warning: true,
    });
  }
  if (report.invalid.length > 0) {
    stats.push({
      key: "invalid",
      text: `${plural(report.invalid.length, "refusé", "refusés")} : mot-clé trop long, page cible, lieu ou langue invalide`,
      warning: true,
    });
  }
  if (report.tooShort > 0) stats.push({ key: "tooShort", text: `${plural(report.tooShort, "trop court", "trop courts")} (2 caractères au moins)`, warning: true });
  return stats;
}

/** Phrase de synthèse : « 3 ajoutés au suivi ; 1 déjà suivi. », ou « Rien à ajouter. ». */
export function reportHeadline(report: AddReport, maxKeywords: number): string {
  const stats = reportStats(report, maxKeywords);
  return stats.length === 0 ? "Rien à ajouter." : `${stats.map((s) => s.text).join(" ; ")}.`;
}

/** Premières requêtes d'une liste, et nombre de celles qui ne sont pas citées. */
export function preview(list: readonly string[], shown: number): { shown: string[]; more: number } {
  return { shown: list.slice(0, shown), more: Math.max(0, list.length - shown) };
}

/**
 * Message de réussite d'un ajout unitaire : ajouté, remis en suivi ou déjà suivi, SANS point final (l'écran l'ajoute).
 * Avec `report.notice` (mot-clé déjà suivi dans un autre lieu, ajouté pour un lieu de plus), la notice remplace le message :
 * elle dit déjà « ajouté pour … », les lieux qui restent suivis et le coût d'un lieu de plus.
 */
export function addKeywordMessage(query: string, report: AddReport): string {
  const primary =
    report.added > 0
      ? `« ${query} » est ajouté au suivi`
      : report.reactivated > 0
        ? `« ${query} » est remis en suivi`
        : report.alreadyTracked > 0
          ? `« ${query} » est déjà suivi`
          : `« ${query} » n'a pas été ajouté`;
  const notice = report.notice?.trim().replace(/\.$/, "");
  return notice && (report.added > 0 || report.reactivated > 0) ? notice : primary;
}

/** Libellé d'une ligne ignorée à l'import : « Ligne 4 : raison ». */
export function ignoredLabel(ignored: { line: number; reason: string }): string {
  return `Ligne ${ignored.line} : ${ignored.reason}`;
}

/** Phrase de lecture du fichier : « 12 lignes lues, dont 2 ignorées ». */
export function importReadLine(report: ImportReport): string {
  const ignored = report.ignored.length;
  const base = plural(report.read, "ligne lue", "lignes lues");
  return ignored > 0 ? `${base}, dont ${plural(ignored, "ignorée", "ignorées")}` : base;
}

/** Corps de POST …/mots-cles/import : le contenu brut, analysé par le serveur. Étiquettes communes facultatives. */
export function buildImportBody(content: string, filename: string | undefined, tagsText: string): { content: string; filename?: string; tags?: string[] } {
  const tags = normalizeTags(tagsText);
  return { content, ...(filename ? { filename } : {}), ...(tags.length > 0 ? { tags } : {}) };
}

export interface GscFields {
  days: string;
  limit: string;
  minImpressions: string;
  tags?: string;
}

export interface GscBody {
  days?: number;
  limit?: number;
  minImpressions?: number;
  tags?: string[];
}

const GSC_LABELS = { days: "Le nombre de jours", limit: "Le nombre de mots-clés", minImpressions: "Le seuil d'impressions" } as const;

/** Valide les champs saisis ; seules les valeurs saisies partent au serveur (les vides gardent ses défauts). */
export function buildGscBody(fields: GscFields, maxKeywords: number): { ok: true; body: GscBody } | { ok: false; error: string } {
  const body: GscBody = {};
  for (const key of ["days", "limit", "minImpressions"] as const) {
    const raw = fields[key].trim();
    if (raw === "") continue;
    const value = Number(raw);
    const { min, max } = gscBounds(maxKeywords)[key];
    if (!/^[0-9]+$/.test(raw) || value < min || value > max) {
      return { ok: false, error: `${GSC_LABELS[key]} doit être un nombre entier compris entre ${min} et ${max}.` };
    }
    body[key] = value;
  }
  const tags = normalizeTags(fields.tags ?? "");
  if (tags.length > 0) body.tags = tags;
  return { ok: true, body };
}

/** Synthèse d'un import Search Console : candidates, retenues, puis le détail du rapport d'ajout. */
export function gscHeadline(result: GscImportReport, maxKeywords: number): string {
  if (result.candidates === 0) return NO_GSC_DATA_MESSAGE;
  const kept = `${plural(result.candidates, "requête candidate", "requêtes candidates")}, ${plural(result.selected, "retenue", "retenues")}`;
  return `${kept}. ${reportHeadline(result.report, maxKeywords)}`;
}

/** Message de réussite (toast) d'un import Search Console. */
export function gscToast(result: GscImportReport): string {
  if (result.candidates === 0) return "Aucune requête Search Console à importer";
  const done = result.report.added + result.report.reactivated;
  return done > 0 ? `${plural(done, "mot-clé ajouté", "mots-clés ajoutés")} depuis Search Console` : "Aucun mot-clé ajouté depuis Search Console";
}

/** Ligne principale : ce que CE site peut reprendre (même identifiant Umami ou même identifiant de site). */
export function attachableHeadline(attachable: number): string {
  if (attachable === 0) return "Aucun mot-clé hérité ne correspond à ce site.";
  return `${plural(attachable, "mot-clé hérité peut être repris", "mots-clés hérités peuvent être repris")} par ce site.`;
}

/** Ligne secondaire : total global des mots-clés sans site, tous sites confondus. */
export function orphansTotalLine(count: number, attachable: number): string {
  const others = count - attachable;
  const base = `${plural(count, "mot-clé hérité n'est rattaché", "mots-clés hérités ne sont rattachés")} à aucun site au total`;
  return others > 0 ? `${base} (${plural(others, "appartient", "appartiennent")} à un autre site ou à un site supprimé).` : `${base}.`;
}

/**
 * Synthèse du rattachement : rattachés, ignorés (déjà présents), laissés faute de place.
 * Sans `maxKeywords`, le plafond est cité sans son chiffre (le panneau des hérités ne le reçoit pas encore).
 */
export function adoptHeadline(report: AdoptReport, maxKeywords?: number): string {
  const parts: string[] = [];
  if (report.adopted > 0) parts.push(`${plural(report.adopted, "rattaché", "rattachés")} à ce site`);
  if (report.skipped > 0) parts.push(`${plural(report.skipped, "ignoré", "ignorés")} (déjà présents sur ce site)`);
  if (report.overLimit > 0) parts.push(`${plural(report.overLimit, "laissé", "laissés")} de côté : au-delà du plafond ${maxKeywords === undefined ? "de" : `de ${maxKeywords}`} mots-clés suivis`);
  return parts.length === 0 ? "Rien à rattacher." : `${parts.join(" ; ")}.`;
}

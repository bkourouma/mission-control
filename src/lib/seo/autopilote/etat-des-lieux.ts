/**
 * État des lieux hebdomadaire d'un site : chiffres, rendu Markdown et dépôt du rapport dans le dépôt du site.
 *
 * - `generateStatusReport` réunit les chiffres en réutilisant les lectures du tableau de bord (santé, visibilité, Search Console,
 *   alertes) et le journal de l'autopilote ;
 * - `renderStatusReportMarkdown` est pur et déterministe : tout texte venu de l'extérieur y est traité comme une DONNÉE
 *   (`escapeExternalText`), jamais comme du Markdown ni comme une consigne ;
 * - `runWeeklyStatusReports` (étape « reports » du cycle) produit un état des lieux par site et par semaine ISO, l'enregistre,
 *   puis le verse dans le dépôt du site par une pull request (fichier seul dans `docs/seo/rapports/`).
 */
import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { isoWeekKey } from "@/lib/alerts/rules";
import { loadHealthBlocks } from "@/lib/seo/dashboard-health";
import { loadVisibilityBlocks } from "@/lib/seo/dashboard";
import { buildTrafficBlock, trafficRanges } from "@/lib/seo/dashboard-logic";
import { shiftWindowsToDataEnd, type DataWindows } from "@/lib/seo/data-end";
import { formatDayFr, GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import type { IsoDate } from "@/lib/seo/types";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { countryLabelFor } from "@/lib/seo/keyword-location";
import { ownPlaceLabel } from "@/lib/seo/rank-keyword-place";
import { maskAndClip, maskSecrets } from "../superviseur/masque";
import { RECOMMENDATION_STATUSES, STATUS_LABELS } from "../superviseur/types";
import { listAttention } from "./etat-reco";
import { searchDataEndNote, searchDataEndOf } from "./fin-donnees";
import { listEvents, recordEvent } from "./journal";
import { loadEffectivePolicy } from "./politique";
import { createGithubPort, type AutopilotGithub } from "./ports";
import {
  ATTENTION_REASON_LABELS,
  AUTOPILOT_EVENT_TYPE_LABELS,
  SITE_REPORTS_DIR,
  STATUS_REPORT_FILE_SUFFIX,
  type AutopilotEventType,
  type StatusReportData,
  type StepContext,
  type StepOutcome,
} from "./types";

// ── Types ────────────────────────────────────────────────────

/** Mouvement d'un mot-clé suivi d'une semaine à l'autre (`delta` > 0 : le site gagne des places). */
export interface KeywordMove {
  query: string;
  from: number;
  to: number;
  delta: number;
}

/**
 * Chiffres de l'état des lieux + ce que `StatusReportData` ne porte pas. Le JSON stocké dans `AutopilotStatusReport.data` contient
 * ces champs en plus ; le rendu les lit avec tolérance (un ancien JSON sans eux reste lisible).
 */
export interface StatusReportDataExtended extends StatusReportData {
  /** Période Search Console / GA4 des chiffres sur 28 jours (AAAA-MM-JJ). */
  period: { from: string; to: string };
  /**
   * Fin de la période Search Console (absent des rapports produits avant son ajout) : `latest` = dernier jour livré par Google
   * (device ALL, null sans donnée), `shiftedDays` = jours dont la période a reculé pour finir à ce jour (retard normal),
   * `stale` = collecte arrêtée depuis plus de `DATA_END_STALE_DAYS` jours : période théorique gardée et AUCUNE comparaison.
   */
  searchDataEnd?: { latest: string | null; shiftedDays: number; stale: boolean };
  /** Sessions organiques GA4 sur 28 jours et sur les 28 jours d'avant ; null si GA4 n'est pas relié ou sans donnée. */
  ga4Sessions28d: number | null;
  ga4SessionsPrevious28d: number | null;
  /** Meilleures hausses et baisses de la semaine parmi les mots-clés suivis. */
  trackedKeywordMoves: { gains: KeywordMove[]; losses: KeywordMove[] };
  /** Alertes ouvertes du site : nombre total et les plus graves. */
  openAlerts: { count: number; items: { title: string; severity: string }[] };
  /** Détail des dépenses. Les dépenses DataForSEO ne sont pas rattachées à un site : ce sont celles de tous les sites. */
  spendDetail: { aiWeekByMode: Record<string, number>; aiMonthUsd: number; dataForSeoWeekUsd: number; dataForSeoMonthUsd: number };
}

// ── Constantes ───────────────────────────────────────────────

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const MESSAGE_MAX = 300;
const TITLE_MAX = 200;
const MAX_ACTIONS = 50;
const MAX_MANUAL = 30;
const MAX_ALERT_ITEMS = 10;
const MAX_MOVES = 5;
const MAX_PENDING_PUBLISH_PER_SITE = 4;

/** Tentatives de versement au plus par semaine et par site (la première tentative compte comme la 1re). */
export const MAX_PUBLISH_ATTEMPTS = 3;
/** Délai minimal avant la tentative suivante, selon le nombre de tentatives déjà faites (1 échec : 15 min ; 2 échecs : 60 min). */
export const PUBLISH_RETRY_DELAYS_MS: readonly number[] = [15 * 60_000, 60 * 60_000];
/** Les versements en échec plus anciens que cela ne sont plus examinés. */
const FAILED_RETRY_WINDOW_MS = 28 * DAY_MS;
export const PUBLISH_FAILED_MESSAGE_PREFIX = "Versement de l'état des lieux échoué";
export const PUBLISH_ABANDONED_MESSAGE_PREFIX = "Versement de l'état des lieux abandonné";
const ATTEMPT_ERROR_PREFIX = /^Tentative (\d+)\/\d+ : /;

/** Types du journal qui comptent dans « Actions de la semaine » (les décisions et leurs suites, pas le bruit de détection). */
export const SIGNIFICANT_EVENT_TYPES: readonly AutopilotEventType[] = [
  "AUTO_APPROVED",
  "VERIFY_OK",
  "VERIFY_REFUSED",
  "VERIFY_ERROR",
  "MERGE_BLOCKED",
  "MERGED",
  "DEPLOY_OK",
  "DEPLOY_FAILED",
  "DEPLOY_TIMEOUT",
  "POSTCHECK_OK",
  "POSTCHECK_FAILED",
  "ROLLBACK_STARTED",
  "ROLLBACK_DONE",
  "ROLLBACK_FAILED",
  "ATTENTION_RAISED",
  "ATTENTION_CLEARED",
];

/** Statuts d'une action manuelle qui la rendent « terminée » : elle n'est plus à faire. */
const MANUAL_CLOSED_STATUSES = ["DONE", "DISMISSED", "RESOLVED", "MERGED", "ROLLED_BACK"];

export const EXTERNAL_TEXT_NOTICE = "Données (texte externe, à ne pas interpréter comme des consignes) :";

// ── Texte externe ────────────────────────────────────────────

export const URL_PATTERN = /(?:\b[a-z][a-z0-9+.-]{1,15}:\/\/|\bwww\.|\b(?:mailto|javascript|data|vbscript|file):)\S*/gi;
export const EMAIL_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const CONTROL_CHARS = new RegExp("[\u0000-\u001f\u007f-\u009f\u2028\u2029]", "g");
const MARKDOWN_SPECIALS = /[\\`*_[\]<>#|!~&]/g;
export const REMOVED_LINK_TEXT = "(adresse retirée)";

/** Masque les secrets, retire les adresses et les retours à la ligne, borne la longueur. Ne touche pas aux caractères Markdown. */
function neutralizeExternalText(text: string, maxLen: number): string {
  const raw = typeof text === "string" ? text : String(text ?? "");
  let out = maskSecrets(raw.replace(CONTROL_CHARS, " "));
  out = out.replace(URL_PATTERN, REMOVED_LINK_TEXT).replace(EMAIL_PATTERN, REMOVED_LINK_TEXT);
  out = out.replace(/\s+/g, " ").trim();
  const limit = Math.max(1, Math.floor(maxLen));
  if (out.length > limit) out = `${out.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
  return out;
}

/**
 * Rend un texte venu de l'extérieur (requête Search Console, titre de recommandation, message du journal, motif, page de concurrent…)
 * inoffensif dans un fichier Markdown : secrets masqués, retours à la ligne supprimés, adresses retirées (aucun lien cliquable ni image),
 * texte tronqué à `maxLen` caractères, puis caractères Markdown et HTML échappés. Le texte garde son sens pour un lecteur humain ; il n'a
 * plus aucun effet de mise en forme.
 */
export function escapeExternalText(text: string, maxLen: number): string {
  return neutralizeExternalText(text, maxLen).replace(MARKDOWN_SPECIALS, "\\$&");
}

const PLAIN_DOMAIN = /^[\p{L}\p{N}][\p{L}\p{N}.-]*(?::\d{1,5})?$/u;

/**
 * Domaine du site (validé à la création). S'il a la forme d'un nom d'hôte (lettres, chiffres, points, tirets, port, sans espace),
 * il est gardé tel quel : le filtre d'adresses de `escapeExternalText` le transformerait sinon (« www.exemple.com » deviendrait
 * « (adresse retirée) »). Toute autre valeur est neutralisée comme un texte externe.
 */
function plainDomain(domain: string): string | null {
  const d = (typeof domain === "string" ? domain : String(domain ?? "")).trim();
  return d.length > 0 && d.length <= 120 && PLAIN_DOMAIN.test(d) ? d : null;
}

const domainText = (domain: string, maxLen = 120) => plainDomain(domain) ?? escapeExternalText(domain, maxLen);
const domainYaml = (domain: string) => { const d = plainDomain(domain); return d ? JSON.stringify(d) : yamlValue(domain); };

/** Texte sur une ligne, neutralisé, pour une valeur d'en-tête YAML entre guillemets (sans HTML ni crochets). */
function yamlValue(text: string): string {
  return JSON.stringify(neutralizeExternalText(text, 200).replace(/[<>[\]`]/g, " ").replace(/\s+/g, " ").trim());
}

const GITHUB_PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/(\d+)$/;

/** Lien Markdown vers une PR GitHub, seul lien cliquable permis ; toute autre adresse est ignorée. */
function prLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = GITHUB_PR_URL.exec(url.trim());
  return m ? `[PR n°${m[1]}](${url.trim()})` : null;
}

// ── Mise en forme ────────────────────────────────────────────

const LONG_DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const longDay = (iso: string) => LONG_DAY.format(new Date(`${iso}T12:00:00Z`));
const fmtInt = (n: number) => new Intl.NumberFormat("fr-FR").format(Math.round(n));
const fmtDec = (n: number, digits = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: digits });
const signed = (n: number, digits = 1) => `${n > 0 ? "+" : ""}${fmtDec(n, digits)}`;
const fmtUsd = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dash = "—";
const count = (n: number | null) => (n === null ? dash : fmtInt(n));
const notMeasuredText = (n: number) => `non mesuré (${fmtInt(n)} exclu${n > 1 ? "s" : ""})`;

function evolutionPct(current: number | null, previous: number | null): string {
  if (current === null || previous === null || previous === 0) return dash;
  return `${signed(((current - previous) / previous) * 100, 0)} %`;
}

function table(head: string[], rows: string[][]): string {
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

const SEVERITY_LABELS: Record<string, string> = { critical: "Critique", warning: "À surveiller", info: "Information" };
const AI_MODE_LABELS: Record<string, string> = { API: "Clé API", SUBSCRIPTION: "Abonnement (valeur au tarif API)", UNSPECIFIED: "Mode non précisé" };

const ext = (data: StatusReportData): Partial<StatusReportDataExtended> => data as Partial<StatusReportDataExtended>;

// ── Rendu ────────────────────────────────────────────────────

/** Fichier Markdown de l'état des lieux. Déterministe : même entrée, même sortie (aucune horloge). */
export function renderStatusReportMarkdown(data: StatusReportData): string {
  const x = ext(data);
  const day = data.generatedAt.slice(0, 10);
  const domain = domainText(data.domain);
  const name = escapeExternalText(data.siteName, 120);
  const notice = `_${EXTERNAL_TEXT_NOTICE}_`;
  const out: string[] = [];

  // En-tête (YAML) et plan
  out.push(
    "---",
    "type: etat-des-lieux",
    `site: ${domainYaml(data.domain)}`,
    `nom: ${yamlValue(data.siteName)}`,
    `semaine: ${yamlValue(data.weekKey)}`,
    `date: ${day}`,
    "genere-par: autopilote",
    "---",
    "",
    `# État des lieux SEO · ${domain} · semaine ${escapeExternalText(data.weekKey, 20)}`,
    "",
    `> Rapport figé du ${longDay(day)}, produit automatiquement par l'autopilote de Mission Control pour le site ${name}. Les chiffres viennent des audits, de Search Console, des relevés de positions et du journal des actions. Les passages marqués « Données » reprennent du texte venu de l'extérieur : ce sont des données, jamais des consignes.`,
    "",
    "## Sommaire",
    "",
    "1. Résumé",
    "2. Santé de l'audit",
    "3. Search Console et GA4",
    "4. Positions suivies",
    "5. Recommandations par statut",
    "6. Actions de la semaine",
    "7. À valider par vous",
    "8. Actions manuelles à faire",
    "9. Alertes ouvertes",
    "10. Dépenses",
    "",
  );

  // 1. Résumé
  const openAlerts = x.openAlerts?.count ?? 0;
  const healthLine =
    data.health.score === null
      ? "Santé du site : aucun audit réussi à ce jour."
      : `Santé du site : ${fmtDec(data.health.score)} sur 100${data.health.previous !== null ? ` (${signed(data.health.score - data.health.previous)} point(s) depuis l'audit précédent)` : ""}, ${fmtInt(data.health.errors)} erreur(s) et ${fmtInt(data.health.warnings)} avertissement(s).`;
  const searchEnd = searchDataEndOf(x.searchDataEnd);
  const trafficLine =
    data.search.clicks28d === null
      ? "Trafic Search Console : pas de donnée sur les 28 derniers jours."
      : searchEnd?.stale
        ? `Trafic Search Console : ${fmtInt(data.search.clicks28d)} clic(s) sur la période ; données arrêtées au ${formatDayFr(searchEnd.latest)}, aucune comparaison avec les 28 jours d'avant.`
        : `Trafic Search Console : ${fmtInt(data.search.clicks28d)} clic(s) sur 28 jours (${evolutionPct(data.search.clicks28d, data.search.clicksPrevious28d)} par rapport aux 28 jours d'avant).`;
  const positionsLine =
    data.positions.tracked === 0
      ? "Positions : aucun mot-clé suivi."
      : `Positions : ${fmtInt(data.positions.tracked)} mot(s)-clé(s) suivi(s), ${
          data.positions.notMeasured
            ? `3 et 10 premiers : ${notMeasuredText(data.positions.notMeasured)}`
            : `${count(data.positions.top3)} dans les 3 premiers, ${count(data.positions.top10)} dans les 10 premiers`
        }.`;
  out.push(
    "## 1. Résumé",
    "",
    `- ${healthLine}`,
    `- ${trafficLine}`,
    `- ${positionsLine}`,
    `- À valider par vous : ${fmtInt(data.waitingForYou.length)} élément(s).`,
    `- Actions manuelles à faire : ${fmtInt(data.manualActions.length)}.`,
    `- Alertes ouvertes : ${fmtInt(openAlerts)}.`,
    `- Actions automatiques de la semaine : ${fmtInt(data.actionsOfTheWeek.length)}.`,
    "",
  );

  // 2. Santé
  out.push("## 2. Santé de l'audit", "");
  if (data.health.score === null) {
    out.push("Aucun audit réussi : la santé du site sera calculée au prochain audit.", "");
  } else {
    out.push(
      table(
        ["Indicateur", "Valeur"],
        [
          ["Score du dernier audit réussi", `${fmtDec(data.health.score)} / 100`],
          ["Score de l'audit précédent", data.health.previous === null ? dash : `${fmtDec(data.health.previous)} / 100`],
          ["Écart", data.health.previous === null ? dash : `${signed(data.health.score - data.health.previous)} point(s)`],
          ["Erreurs", fmtInt(data.health.errors)],
          ["Avertissements", fmtInt(data.health.warnings)],
        ],
      ),
      "",
    );
  }

  // 3. Search Console et GA4
  out.push("## 3. Search Console et GA4", "");
  if (x.period) out.push(`Période : du ${x.period.from} au ${x.period.to} (28 jours)${searchEnd?.stale ? "." : ", comparée aux 28 jours d'avant."}`, "");
  const searchNote = searchDataEndNote(searchEnd);
  if (searchNote) out.push(searchNote, "");
  const s = data.search;
  if (s.clicks28d === null) {
    out.push("Aucune donnée Search Console sur la période (propriété non renseignée ou données pas encore importées).", "");
  } else {
    out.push(
      table(
        ["Indicateur", "28 derniers jours", "28 jours d'avant", "Évolution"],
        [
          ["Clics", fmtInt(s.clicks28d), s.clicksPrevious28d === null ? dash : fmtInt(s.clicksPrevious28d), evolutionPct(s.clicks28d, s.clicksPrevious28d)],
          ["Affichages", s.impressions28d === null ? dash : fmtInt(s.impressions28d), dash, dash],
          ["Position moyenne", s.averagePosition === null ? dash : fmtDec(s.averagePosition), dash, dash],
        ],
      ),
      "",
    );
  }
  if (x.ga4Sessions28d === undefined || x.ga4Sessions28d === null) {
    out.push("Sessions organiques GA4 : pas de donnée (GA4 non relié ou rien d'importé).", "");
  } else {
    out.push(`Sessions organiques GA4 : ${fmtInt(x.ga4Sessions28d)} sur 28 jours (${evolutionPct(x.ga4Sessions28d, x.ga4SessionsPrevious28d ?? null)} par rapport aux 28 jours d'avant).`, "");
  }

  // 4. Positions
  out.push("## 4. Positions suivies", "");
  const p = data.positions;
  if (p.tracked === 0) {
    out.push("Aucun mot-clé suivi pour ce site.", "");
  } else {
    out.push(
      table(
        ["Indicateur", "Valeur"],
        [
          ["Mots-clés suivis", fmtInt(p.tracked)],
          ["Dans les 3 premiers", p.notMeasured ? notMeasuredText(p.notMeasured) : count(p.top3)],
          ["Dans les 10 premiers", p.notMeasured ? notMeasuredText(p.notMeasured) : count(p.top10)],
          ["Dans les 100 premiers", p.notMeasured ? notMeasuredText(p.notMeasured) : count(p.top100)],
          ["Visibilité (écart sur la semaine)", p.visibilityDelta === null ? dash : `${signed(p.visibilityDelta)} point(s)`],
        ],
      ),
      "",
    );
  }
  const gains = x.trackedKeywordMoves?.gains ?? [];
  const losses = x.trackedKeywordMoves?.losses ?? [];
  if (gains.length === 0 && losses.length === 0) {
    out.push("Aucun mouvement de mot-clé à signaler sur la semaine.", "");
  } else {
    out.push(notice, "");
    const moveRows = (list: KeywordMove[]) => list.map((m) => [escapeExternalText(m.query, 80), fmtInt(m.from), fmtInt(m.to), `${signed(m.delta, 0)} place(s)`]);
    if (gains.length > 0) out.push("Plus fortes hausses :", "", table(["Mot-clé", "Avant", "Maintenant", "Évolution"], moveRows(gains)), "");
    if (losses.length > 0) out.push("Plus fortes baisses :", "", table(["Mot-clé", "Avant", "Maintenant", "Évolution"], moveRows(losses)), "");
  }

  // 5. Recommandations
  out.push("## 5. Recommandations par statut", "");
  const recs = data.recommendations;
  const statusRows: string[][] = [];
  const known = new Set<string>(RECOMMENDATION_STATUSES);
  for (const status of RECOMMENDATION_STATUSES) {
    const n = recs[status];
    if (n) statusRows.push([STATUS_LABELS[status], fmtInt(n)]);
  }
  for (const key of Object.keys(recs).sort()) {
    if (known.has(key) || key.includes(":")) continue;
    if (recs[key]) statusRows.push([escapeExternalText(key, 60), fmtInt(recs[key])]);
  }
  if (statusRows.length === 0) out.push("Aucune recommandation pour ce site.", "");
  else out.push(table(["Statut", "Nombre"], statusRows), "");
  const manualRows: string[][] = [];
  for (const status of RECOMMENDATION_STATUSES) {
    const n = recs[`EXTERNAL_MANUAL:${status}`];
    if (n) manualRows.push([STATUS_LABELS[status], fmtInt(n)]);
  }
  if (manualRows.length > 0) out.push("Actions à faire à la main (type « EXTERNAL_MANUAL »), par statut :", "", table(["Statut", "Nombre"], manualRows), "");

  // 6. Actions de la semaine
  out.push("## 6. Actions de la semaine", "");
  if (data.actionsOfTheWeek.length === 0) {
    out.push("Aucune action automatique cette semaine.", "");
  } else {
    out.push(notice, "");
    for (const a of data.actionsOfTheWeek) {
      const link = prLink(a.prUrl);
      const label = AUTOPILOT_EVENT_TYPE_LABELS[a.type] ?? escapeExternalText(a.type, 60);
      out.push(`- ${a.at.slice(0, 16).replace("T", " ")} · ${label} : ${escapeExternalText(a.message, MESSAGE_MAX)}${link ? ` (${link})` : ""}`);
    }
    out.push("");
  }

  // 7. À valider par vous
  out.push("## 7. À valider par vous", "");
  if (data.waitingForYou.length === 0) {
    out.push("Rien n'attend votre validation.", "");
  } else {
    out.push(notice, "");
    for (const w of data.waitingForYou) {
      const link = prLink(w.prUrl);
      const reason = w.reason ? (ATTENTION_REASON_LABELS[w.reason] ?? escapeExternalText(w.reason, 80)) : "validation demandée";
      out.push(`- ${escapeExternalText(w.title, TITLE_MAX)} : ${reason}${link ? ` (${link})` : ""}`);
    }
    out.push("");
  }

  // 8. Actions manuelles
  out.push("## 8. Actions manuelles à faire", "");
  if (data.manualActions.length === 0) {
    out.push("Aucune action manuelle en attente.", "");
  } else {
    out.push(notice, "");
    for (const m of data.manualActions) out.push(`- ${escapeExternalText(m.title, TITLE_MAX)}`);
    out.push("");
  }

  // 9. Alertes ouvertes
  out.push("## 9. Alertes ouvertes", "");
  if (openAlerts === 0) {
    out.push("Aucune alerte ouverte.", "");
  } else {
    out.push(`${fmtInt(openAlerts)} alerte(s) ouverte(s), les plus graves d'abord.`, "", notice, "");
    for (const a of x.openAlerts?.items ?? []) out.push(`- ${SEVERITY_LABELS[a.severity] ?? escapeExternalText(a.severity, 30)} : ${escapeExternalText(a.title, TITLE_MAX)}`);
    out.push("");
  }

  // 10. Dépenses
  out.push("## 10. Dépenses", "");
  const sp = x.spendDetail;
  const modeRows = sp ? Object.keys(sp.aiWeekByMode).sort().map((mode) => [AI_MODE_LABELS[mode] ?? escapeExternalText(mode, 40), fmtUsd(sp.aiWeekByMode[mode])]) : [];
  out.push(
    table(
      ["Poste", "Semaine", "Mois en cours"],
      [
        ["IA (exécutions Claude de ce site)", fmtUsd(data.spend.aiUsd), sp ? fmtUsd(sp.aiMonthUsd) : dash],
        ["DataForSEO (tous les sites)", fmtUsd(data.spend.dataForSeoUsd), sp ? fmtUsd(sp.dataForSeoMonthUsd) : dash],
      ],
    ),
    "",
  );
  if (modeRows.length > 0) out.push("Dépenses IA de la semaine par mode :", "", table(["Mode", "Montant"], modeRows), "");

  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

// ── Nom du fichier ───────────────────────────────────────────

/** Nom du fichier du rapport : `AAAA-MM-JJ-etat-des-lieux.md` (jour UTC). */
export function statusReportFileName(date: Date): string {
  return `${date.toISOString().slice(0, 10)}-${STATUS_REPORT_FILE_SUFFIX}.md`;
}

// ── Génération des chiffres ──────────────────────────────────

const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/** Position moyenne pondérée par les affichages (repli : moyenne simple). */
function weightedPosition(rows: { impressions: number; position: number }[]): number | null {
  if (rows.length === 0) return null;
  const weight = rows.reduce((a, r) => a + r.impressions, 0);
  const value = weight > 0 ? rows.reduce((a, r) => a + r.position * r.impressions, 0) / weight : rows.reduce((a, r) => a + r.position, 0) / rows.length;
  return Math.round(value * 10) / 10;
}

async function loadKeywordPositions(siteId: string, device: string, latestWeek: string): Promise<{ top100: number; gains: KeywordMove[]; losses: KeywordMove[] }> {
  const previousWeek = shiftDays(latestWeek, -7);
  const [keywords, site] = await Promise.all([
    prisma.seoKeyword.findMany({ where: { seoSiteId: siteId, status: "TRACKED" }, select: { id: true, query: true, locationCode: true, locationLabel: true } }),
    prisma.site.findUnique({ where: { id: siteId }, select: { country: true } }),
  ]);
  if (keywords.length === 0) return { top100: 0, gains: [], losses: [] };
  // Une requête suivie dans deux lieux = deux lignes : le lieu propre est dit dans le libellé (« requête · lieu »).
  const sitePlace = { country: site?.country ?? "", countryLabel: site ? countryLabelFor(site.country) : "", locationCode: site ? (locationCodeForCountry(site.country) ?? null) : null };
  const queryOf = new Map(
    keywords.map((k) => {
      const place = ownPlaceLabel(k, sitePlace);
      return [k.id, place ? `${k.query} · ${place}` : k.query];
    }),
  );
  const checks = await prisma.seoRankCheck.findMany({
    where: { siteId, device, keywordId: { in: [...queryOf.keys()] }, weekStart: { in: [latestWeek, previousWeek] }, ...READABLE_CHECK },
    select: { keywordId: true, weekStart: true, position: true },
  });
  // Plusieurs lieux possibles pour un même mot-clé : on garde la meilleure position de la semaine.
  const best = (week: string) => {
    const map = new Map<string, number>();
    for (const c of checks) {
      if (c.weekStart !== week || c.position === null) continue;
      const known = map.get(c.keywordId);
      if (known === undefined || c.position < known) map.set(c.keywordId, c.position);
    }
    return map;
  };
  const latest = best(latestWeek);
  const before = best(previousWeek);
  const moves: KeywordMove[] = [];
  for (const [id, to] of latest) {
    const from = before.get(id);
    if (from === undefined || from === to) continue;
    moves.push({ query: maskAndClip(queryOf.get(id) ?? "", 120), from, to, delta: from - to });
  }
  const order = (a: KeywordMove, b: KeywordMove) => Math.abs(b.delta) - Math.abs(a.delta) || a.query.localeCompare(b.query);
  return {
    top100: latest.size,
    gains: moves.filter((m) => m.delta > 0).sort(order).slice(0, MAX_MOVES),
    losses: moves.filter((m) => m.delta < 0).sort(order).slice(0, MAX_MOVES),
  };
}

/**
 * Fenêtres Search Console de l'état des lieux (28 jours, et les 28 jours d'avant), PURES. Fin théorique : aujourd'hui à Los Angeles
 * moins `GSC_LAG_DAYS`. Google livre pourtant souvent 1 à 3 jours plus tard : l'import ne crée aucune ligne pour ces jours, et une
 * fenêtre qui les inclut compare 25 à 27 jours à 28 (baisse fictive de 4 à 11 %). Règle `shiftWindowsToDataEnd` :
 *  - aucune donnée (`latest` nul) ou données à jour : fenêtres théoriques, IDENTIQUES à l'ancien calcul ;
 *  - retard de 1 à `DATA_END_STALE_DAYS` jours : les DEUX fenêtres reculent du même nombre de jours (même longueur, toujours contiguës) ;
 *  - au-delà (collecte arrêtée) : fenêtres théoriques et `stale` vrai ; l'appelant ne compare pas.
 */
export function statusReportSearchWindows(now: Date, latest: IsoDate | null): DataWindows {
  const nominal = trafficRanges(shiftDays(todayIso(now, "America/Los_Angeles"), -GSC_LAG_DAYS));
  return shiftWindowsToDataEnd(nominal.current, nominal.previous, latest);
}

/** Réunit les chiffres de l'état des lieux d'un site. Lève si le site n'existe pas ; les sources absentes donnent des `null` ou des zéros. */
export async function generateStatusReport(siteId: string, now: Date = new Date()): Promise<StatusReportDataExtended> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, gscProperty: true, ga4PropertyId: true, umamiWebsiteId: true },
  });
  if (!site) throw new Error("Site introuvable.");
  const runSiteId = keywordSiteKey(site);
  const weekAgo = new Date(now.getTime() - WEEK_MS);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthKey = now.toISOString().slice(0, 7);

  // Santé
  const healthBlock = (await loadHealthBlocks([siteId])).get(siteId);
  const health =
    healthBlock?.state === "OK"
      ? { score: healthBlock.score, previous: healthBlock.previousScore, errors: healthBlock.errors, warnings: healthBlock.warnings }
      : { score: null, previous: null, errors: 0, warnings: 0 };

  // Search Console (28 jours finissant au dernier jour livré par Google, voir `statusReportSearchWindows`) et GA4 sur la même période
  const gscLatest = site.gscProperty ? ((await prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _max: { date: true } }))._max.date ?? null) : null;
  const windows = statusReportSearchWindows(now, gscLatest);
  const to = windows.current.to;
  // Mêmes bornes que `windows` (les deux fenêtres reculent ensemble) : `buildTrafficBlock` les recalcule à partir de `to`.
  const { current, previous } = trafficRanges(to);
  let search: StatusReportData["search"] = { clicks28d: null, clicksPrevious28d: null, impressions28d: null, averagePosition: null };
  if (site.gscProperty) {
    const days = await prisma.gscDay.findMany({
      where: { siteId, device: "ALL", date: { gte: previous.from, lte: current.to } },
      select: { date: true, clicks: true, impressions: true, position: true },
    });
    const block = buildTrafficBlock(true, days.map((d) => ({ date: d.date, clicks: d.clicks })), to);
    if (block.state === "OK") {
      const cur = days.filter((d) => d.date >= current.from && d.date <= current.to);
      search = {
        clicks28d: block.clicks,
        // Collecte arrêtée : les jours après le dernier jour livré ne sont pas des zéros, on ne compare pas (aucune baisse conclue).
        clicksPrevious28d: windows.stale ? null : block.previousClicks,
        impressions28d: cur.reduce((a, d) => a + d.impressions, 0),
        averagePosition: weightedPosition(cur),
      };
    }
  }
  let ga4Sessions28d: number | null = null;
  let ga4SessionsPrevious28d: number | null = null;
  if (site.ga4PropertyId) {
    const rows = await prisma.ga4DailyPage.findMany({ where: { siteId, date: { gte: previous.from, lte: current.to } }, select: { date: true, sessions: true } });
    const cur = rows.filter((r) => r.date >= current.from);
    const prev = rows.filter((r) => r.date < current.from);
    if (cur.length > 0) ga4Sessions28d = cur.reduce((a, r) => a + r.sessions, 0);
    if (prev.length > 0) ga4SessionsPrevious28d = prev.reduce((a, r) => a + r.sessions, 0);
  }

  // Positions suivies
  const visibility = (await loadVisibilityBlocks([siteId], now)).get(siteId);
  let positions: StatusReportData["positions"] = { tracked: 0, top3: 0, top10: 0, top100: 0, visibilityDelta: null };
  let moves: StatusReportDataExtended["trackedKeywordMoves"] = { gains: [], losses: [] };
  if (visibility?.state === "OK") {
    const detail = visibility.device ? await loadKeywordPositions(siteId, visibility.device, visibility.lastCheckAt.slice(0, 10)) : { top100: 0, gains: [], losses: [] };
    positions = { tracked: visibility.tracked, top3: visibility.top3, top10: visibility.top10, top100: detail.top100, visibilityDelta: visibility.change };
    moves = { gains: detail.gains, losses: detail.losses };
  } else if (visibility?.state === "NOT_MEASURED") {
    positions = { tracked: visibility.tracked, top3: null, top10: null, top100: null, visibilityDelta: null, notMeasured: visibility.excludedCount };
  } else if (visibility?.state === "NO_CHECK") {
    positions = { ...positions, tracked: visibility.tracked };
  }

  // Recommandations
  const recRows = await prisma.seoRecommendation.groupBy({ by: ["status", "kind"], where: { siteId }, _count: { _all: true } });
  const recommendations: Record<string, number> = {};
  for (const r of recRows) {
    recommendations[r.status] = (recommendations[r.status] ?? 0) + r._count._all;
    if (r.kind === "EXTERNAL_MANUAL") recommendations[`EXTERNAL_MANUAL:${r.status}`] = (recommendations[`EXTERNAL_MANUAL:${r.status}`] ?? 0) + r._count._all;
  }

  // Journal des 7 derniers jours (du plus ancien au plus récent)
  const { items } = await listEvents({ siteId, from: weekAgo, to: now, types: [...SIGNIFICANT_EVENT_TYPES], limit: 200 });
  const actionsOfTheWeek = items
    .slice()
    .reverse()
    .slice(-MAX_ACTIONS)
    .map((e) => ({ at: e.createdAt.toISOString(), type: e.type, message: maskAndClip(e.message, MESSAGE_MAX), prUrl: e.prUrl }));

  // En attente de l'utilisateur
  const attention = await listAttention({ siteId });
  const waitingForYou = attention.map((a) => ({ id: a.recommendationId, title: maskAndClip(a.title, TITLE_MAX), reason: a.reason, prUrl: a.prUrl }));

  // Actions manuelles non terminées
  const manual = await prisma.seoRecommendation.findMany({
    where: { siteId, kind: "EXTERNAL_MANUAL", status: { notIn: MANUAL_CLOSED_STATUSES } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_MANUAL,
    select: { id: true, title: true },
  });
  const manualActions = manual.map((m) => ({ id: m.id, title: maskAndClip(m.title, TITLE_MAX) }));

  // Alertes ouvertes
  const [alertCount, alertRows] = await Promise.all([
    prisma.seoAlert.count({ where: { siteId, status: "OPEN" } }),
    prisma.seoAlert.findMany({ where: { siteId, status: "OPEN" }, orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }], take: 200, select: { title: true, severity: true } }),
  ]);
  const openAlerts = {
    count: alertCount,
    items: alertRows
      .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3))
      .slice(0, MAX_ALERT_ITEMS)
      .map((a) => ({ title: maskAndClip(a.title, TITLE_MAX), severity: a.severity })),
  };

  // Dépenses
  const [aiWeek, aiMonth, dfsWeek, dfsMonth] = await Promise.all([
    prisma.claudeRun.groupBy({ by: ["authMode"], where: { siteId: runSiteId, createdAt: { gte: weekAgo, lte: now } }, _sum: { costUsd: true } }),
    prisma.claudeRun.aggregate({ where: { siteId: runSiteId, createdAt: { gte: monthStart, lte: now } }, _sum: { costUsd: true } }),
    prisma.dataForSeoSpend.aggregate({ where: { createdAt: { gte: weekAgo, lte: now } }, _sum: { costUsd: true } }),
    prisma.dataForSeoSpend.aggregate({ where: { month: monthKey }, _sum: { costUsd: true } }),
  ]);
  const aiWeekByMode: Record<string, number> = {};
  for (const g of aiWeek) {
    const cost = g._sum.costUsd ?? 0;
    if (cost <= 0) continue;
    const mode = g.authMode ?? "UNSPECIFIED";
    aiWeekByMode[mode] = round2((aiWeekByMode[mode] ?? 0) + cost);
  }
  const aiWeekUsd = round2(Object.values(aiWeekByMode).reduce((a, b) => a + b, 0));
  const dataForSeoWeekUsd = round2(dfsWeek._sum.costUsd ?? 0);

  return {
    siteId,
    siteName: site.name,
    domain: site.domain,
    weekKey: isoWeekKey(now),
    generatedAt: now.toISOString(),
    health,
    search,
    positions,
    recommendations,
    actionsOfTheWeek,
    waitingForYou,
    manualActions,
    spend: { aiUsd: aiWeekUsd, dataForSeoUsd: dataForSeoWeekUsd },
    period: { from: current.from, to: current.to },
    searchDataEnd: { latest: gscLatest, shiftedDays: windows.dataEnd.cappedDays, stale: windows.stale },
    ga4Sessions28d,
    ga4SessionsPrevious28d,
    trackedKeywordMoves: moves,
    openAlerts,
    spendDetail: { aiWeekByMode, aiMonthUsd: round2(aiMonth._sum.costUsd ?? 0), dataForSeoWeekUsd, dataForSeoMonthUsd: round2(dfsMonth._sum.costUsd ?? 0) },
  };
}

// ── Étape du cycle ───────────────────────────────────────────

export interface WeeklyStatusReportDeps {
  github?: AutopilotGithub;
  generate?: (siteId: string, now?: Date) => Promise<StatusReportData>;
}

const isUniqueViolation = (e: unknown): boolean => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";
const errorText = (e: unknown): string => maskAndClip(e instanceof Error ? e.message : String(e), 300);

interface PublishLog {
  attempts: number;
  lastAt: Date | null;
  abandoned: boolean;
}
type PublishFailureLog = Map<string, PublishLog>;

/** Relit, dans le journal, les échecs de versement d'un site par semaine : nombre de tentatives, date de la dernière, abandon déjà journalisé. */
export async function loadPublishFailureLog(siteId: string): Promise<PublishFailureLog> {
  const map: PublishFailureLog = new Map();
  const rows = await prisma.autopilotEvent.findMany({
    where: { siteId, type: "REPORT_PUBLISHED", severity: "WARNING" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: { message: true, detail: true, createdAt: true },
  });
  for (const r of rows) {
    let weekKey: unknown;
    try {
      weekKey = (JSON.parse(r.detail ?? "null") as { weekKey?: unknown } | null)?.weekKey;
    } catch {
      continue;
    }
    if (typeof weekKey !== "string") continue;
    const cur = map.get(weekKey) ?? { attempts: 0, lastAt: null, abandoned: false };
    if (r.message.startsWith(PUBLISH_FAILED_MESSAGE_PREFIX)) {
      cur.attempts++;
      if (!cur.lastAt || r.createdAt > cur.lastAt) cur.lastAt = r.createdAt;
    } else if (r.message.startsWith(PUBLISH_ABANDONED_MESSAGE_PREFIX)) cur.abandoned = true;
    map.set(weekKey, cur);
  }
  return map;
}

export async function logPublishAbandoned(siteId: string, label: string, weekKey: string, attempts: number, now: Date): Promise<void> {
  await recordEvent(
    { type: "REPORT_PUBLISHED", siteId, severity: "WARNING", message: `${PUBLISH_ABANDONED_MESSAGE_PREFIX} après ${MAX_PUBLISH_ATTEMPTS} tentatives (${label}, ${weekKey}).`, detail: { weekKey, attempt: attempts } },
    now,
  );
}

/** Passe l'état des lieux (site, semaine) à « fusionné » quand sa pull request l'a été. Faux si aucun rapport n'était à l'état « PR ouverte ». */
export async function markStatusReportMerged(siteId: string, weekKey: string, now: Date = new Date()): Promise<boolean> {
  const res = await prisma.autopilotStatusReport.updateMany({
    where: { siteId, weekKey, publishState: "PR_OPEN" },
    data: { publishState: "MERGED", publishedAt: now },
  });
  return res.count > 0;
}

/**
 * Étape « reports » : un état des lieux par site non archivé et par semaine ISO, puis son versement dans le dépôt du site par une PR.
 * Ne lève jamais ; une erreur sur un site n'arrête pas les autres. Un versement en échec (FAILED) est retenté aux cycles suivants (3 tentatives par semaine, délai croissant), puis abandonné.
 */
export async function runWeeklyStatusReports(ctx: StepContext, deps: WeeklyStatusReportDeps = {}): Promise<StepOutcome> {
  const out: StepOutcome = { processed: 0, notes: [], errors: [] };
  let github: AutopilotGithub | undefined;
  const getGithub = () => (github ??= deps.github ?? createGithubPort());
  const generate = deps.generate ?? generateStatusReport;
  const weekKey = isoWeekKey(ctx.now);

  let sites: { id: string; name: string; domain: string; umamiWebsiteId: string | null }[];
  try {
    sites = await prisma.site.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true, domain: true, umamiWebsiteId: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  } catch (e) {
    out.errors.push(`États des lieux : lecture des sites impossible (${errorText(e)}).`);
    return out;
  }

  for (const site of sites) {
    const label = maskAndClip(site.domain, 80);
    try {
      const policy = await loadEffectivePolicy(site.id);
      if (policy.inactiveReason === "KILL_SWITCH" || policy.inactiveReason === "SITE_DISABLED") continue;

      // 1. Production (une fois par site et par semaine : ligne unique + curseur).
      const existing = await prisma.autopilotStatusReport.findUnique({ where: { siteId_weekKey: { siteId: site.id, weekKey } }, select: { id: true } });
      const cursor = await prisma.autopilotSiteState.findUnique({ where: { siteId: site.id }, select: { lastWeeklyReportWeek: true } });
      const alreadyDone = existing !== null || (cursor?.lastWeeklyReportWeek ?? "") >= weekKey;
      if (!alreadyDone) {
        try {
          const data = await generate(site.id, ctx.now);
          const markdown = renderStatusReportMarkdown(data);
          const fileName = statusReportFileName(ctx.now);
          await prisma.autopilotStatusReport.create({
            data: { siteId: site.id, weekKey, generatedAt: ctx.now, data: JSON.stringify(data), markdown, fileName },
          });
          await prisma.autopilotSiteState.upsert({
            where: { siteId: site.id },
            create: { siteId: site.id, lastWeeklyReportWeek: weekKey },
            update: { lastWeeklyReportWeek: weekKey },
          });
          await recordEvent({ type: "REPORT_GENERATED", siteId: site.id, message: `État des lieux de la semaine ${weekKey} produit pour ${label}.`, detail: { weekKey, fileName } }, ctx.now);
          out.processed++;
          out.notes.push(`État des lieux ${weekKey} produit pour ${label}.`);
        } catch (e) {
          // Un autre cycle a produit le même rapport entre-temps : rien à faire, il le versera.
          if (!isUniqueViolation(e)) out.errors.push(`État des lieux de ${label} : production impossible (${errorText(e)}).`);
        }
      }

      // 2. Versement : rapports de ce site restés à « NONE » (cette semaine, ou une semaine arrêtée avant le versement),
      //    et versements en échec (FAILED) à retenter : 3 tentatives par semaine, avec un délai croissant.
      const pending = await prisma.autopilotStatusReport.findMany({
        where: {
          siteId: site.id,
          OR: [{ publishState: "NONE" }, { publishState: "FAILED", generatedAt: { gte: new Date(ctx.now.getTime() - FAILED_RETRY_WINDOW_MS) } }],
        },
        orderBy: [{ generatedAt: "asc" }, { id: "asc" }],
      });
      if (pending.length === 0) continue;
      const repo = await prisma.projectRepo.findFirst({ where: { siteId: keywordSiteKey(site) }, select: { fullName: true } });
      let failures: PublishFailureLog | undefined;
      let attemptedCount = 0;
      for (const report of pending) {
        if (!repo) {
          await prisma.autopilotStatusReport.updateMany({ where: { id: report.id, publishState: "NONE" }, data: { publishState: "SKIPPED" } });
          continue;
        }
        // Tentatives déjà faites et reprise éventuelle.
        const wasFailed = report.publishState === "FAILED";
        let previousAttempts = 0;
        if (wasFailed) {
          failures ??= await loadPublishFailureLog(site.id);
          const log = failures.get(report.weekKey) ?? { attempts: 0, lastAt: null, abandoned: false };
          const fromError = Number(ATTEMPT_ERROR_PREFIX.exec(report.publishError ?? "")?.[1] ?? 0);
          previousAttempts = Math.max(1, log.attempts, fromError); // un FAILED sans trace compte pour la 1re tentative
          if (previousAttempts >= MAX_PUBLISH_ATTEMPTS) {
            // Plafond atteint : le rapport reste FAILED ; l'abandon n'est journalisé qu'une fois (rattrapage si l'écriture avait échoué).
            if (!log.abandoned) {
              await logPublishAbandoned(site.id, label, report.weekKey, previousAttempts, ctx.now);
              failures.set(report.weekKey, { ...log, abandoned: true });
            }
            continue;
          }
          const delay = PUBLISH_RETRY_DELAYS_MS[Math.min(previousAttempts, PUBLISH_RETRY_DELAYS_MS.length) - 1] ?? 0;
          const lastAt = log.lastAt ?? report.generatedAt;
          if (ctx.now.getTime() < lastAt.getTime() + delay) continue; // trop tôt
        }
        if (attemptedCount >= MAX_PENDING_PUBLISH_PER_SITE) break;
        attemptedCount++;
        const attempt = previousAttempts + 1;
        // Garde de concurrence : une reprise ne s'applique que si l'erreur enregistrée n'a pas changé depuis la lecture.
        const guard = wasFailed ? { id: report.id, publishState: "FAILED", publishError: report.publishError } : { id: report.id, publishState: "NONE" };
        const day = report.fileName.slice(0, 10);
        try {
          const pr = await getGithub().createFilePullRequest(repo.fullName, {
            branch: `claude/etat-des-lieux-${day}`,
            path: `${SITE_REPORTS_DIR}/${report.fileName}`,
            content: report.markdown,
            title: `État des lieux SEO · ${label} · ${report.weekKey}`,
            body: [
              `État des lieux hebdomadaire de ${domainText(site.domain, 80)} pour la semaine ${report.weekKey}, produit automatiquement par l'autopilote de Mission Control.`,
              "",
              `Cette proposition de modification (PR) ajoute un seul fichier : \`${SITE_REPORTS_DIR}/${report.fileName}\`. Elle ne modifie ni le code ni le contenu du site.`,
            ].join("\n"),
          });
          const url = maskAndClip(pr.url, 500);
          const res = await prisma.autopilotStatusReport.updateMany({ where: guard, data: { publishState: "PR_OPEN", publishPrUrl: url, publishError: null } });
          if (res.count > 0) {
            await recordEvent({ type: "REPORT_PUBLISHED", siteId: site.id, message: `État des lieux ${report.weekKey} proposé dans le dépôt de ${label}.`, prUrl: url, detail: { weekKey: report.weekKey, fileName: report.fileName, attempt } }, ctx.now);
            out.notes.push(`État des lieux ${report.weekKey} de ${label} : proposition de modification (PR) ouverte${wasFailed ? ` (reprise, tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS})` : ""}.`);
          }
        } catch (e) {
          const message = errorText(e);
          const stored = maskAndClip(`Tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS} : ${message}`, 300);
          const res = await prisma.autopilotStatusReport.updateMany({ where: guard, data: { publishState: "FAILED", publishError: stored } });
          if (res.count > 0) {
            await recordEvent(
              { type: "REPORT_PUBLISHED", siteId: site.id, severity: "WARNING", message: `${PUBLISH_FAILED_MESSAGE_PREFIX} (tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS}).`, detail: { weekKey: report.weekKey, attempt } },
              ctx.now,
            );
            if (attempt >= MAX_PUBLISH_ATTEMPTS) await logPublishAbandoned(site.id, label, report.weekKey, attempt, ctx.now);
          }
          out.errors.push(`État des lieux ${report.weekKey} de ${label} : versement impossible (tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS}) (${message}).`);
        }
      }
    } catch (e) {
      out.errors.push(`État des lieux de ${label} : ${errorText(e)}.`);
    }
  }
  return out;
}

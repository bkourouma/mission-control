/**
 * Alertes SEO par e-mail : logique PURE (aucun accès à la base ni au réseau), partagée par l'envoi (email.ts), la route des
 * réglages et l'écran. Aucune importation de Prisma : ce module est aussi chargé côté navigateur.
 *
 * Suivi des envois SANS colonne dédiée : le journal AlertLog, avec des clés à préfixe distinct « seomail: » (jamais « seo: »,
 * que la collecte WhatsApp lit, ni « seo:more: »).
 *  - `seomail:<SeoAlert.id>`                  : alerte détaillée dans l'e-mail ;
 *  - `seomail:more:<n>:<id>.<id>…`            : ligne « …et N autres alertes » (100 identifiants au plus, comme WhatsApp) ;
 *  - `seomail:batch:<siteId>:<millisecondes>` : un enregistrement par e-mail réellement parti (limite horaire par site).
 */
import { z } from "zod";
import { aggravatedBatchTitle, groupByKeyword, isAggravated, keywordTitle } from "./keyword-lines";
import {
  ALERT_KIND_SWITCH,
  ALERT_SEVERITY_LABELS,
  DEFAULT_SITE_ALERT_SETTINGS,
  isSilentAlert,
  parseAlertDetail,
  type AlertDetail,
  type AlertDetailValue,
  type AlertSeverity,
  type AlertSwitchKey,
  type SeoAlertKind,
} from "./types";

/** Alertes détaillées par e-mail ; le reste tient dans la ligne de débordement (même règle que WhatsApp). */
export const MAX_INDIVIDUAL = 5;
/** Identifiants listés dans la clé de débordement. */
export const MAX_OVERFLOW_IDS = 100;
/** E-mails au plus par heure et par site. */
export const MAX_EMAILS_PER_HOUR = 6;
/** Durée de vie d'une situation à notifier (même valeur que le moteur WhatsApp). */
export const MAX_AGE_MS = 12 * 3_600_000;

export const MAIL_PREFIX = "seomail:";
export const MAIL_MORE_PREFIX = "seomail:more:";
export const MAIL_BATCH_PREFIX = "seomail:batch:";
/** Valeur du champ `kind` des journaux d'e-mail (le moteur WhatsApp ne lit jamais ce type). */
export const MAIL_LOG_KIND = "seo-email";
export const MAIL_BATCH_KIND = "seo-email-batch";

export const mailKey = (alertId: string) => `${MAIL_PREFIX}${alertId}`;

export function mailOverflowKey(ids: readonly string[]): string {
  const listed = ids.slice(0, MAX_OVERFLOW_IDS);
  return `${MAIL_MORE_PREFIX}${listed.length}:${listed.join(".")}`;
}

/** Identifiants d'une clé de débordement ; vide si la clé n'a pas la forme attendue. */
export function mailOverflowIds(key: string): string[] {
  if (!key.startsWith(MAIL_MORE_PREFIX)) return [];
  const [count, list] = key.slice(MAIL_MORE_PREFIX.length).split(":");
  if (!list || !/^[0-9]+$/.test(count ?? "")) return [];
  const ids = list.split(".").filter((id) => /^[a-z0-9]+$/i.test(id));
  return ids.length === Number(count) ? ids : [];
}

export const mailBatchKey = (siteId: string, now: Date) => `${MAIL_BATCH_PREFIX}${siteId}:${now.getTime()}`;

// ── Adresse du destinataire ───────────────────────────────────

export const ALERT_EMAIL_INVALID_MESSAGE = "Indiquez une adresse e-mail valide pour recevoir les alertes.";
export const ALERT_EMAIL_MAX_LENGTH = 254;

/** Forme simple : une seule adresse, ni espace ni virgule ni chevron (même garde-fou que l'envoi). */
const SIMPLE_EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/** Adresse unique : espaces de bord retirés, minuscules, 254 caractères au plus, aucun saut de ligne. */
export const alertEmailAddressSchema = z
  .string()
  .refine((v) => !/[\r\n]/.test(v), ALERT_EMAIL_INVALID_MESSAGE)
  .transform((v) => v.trim().toLowerCase())
  .refine((v) => v.length > 0 && v.length <= ALERT_EMAIL_MAX_LENGTH && SIMPLE_EMAIL.test(v), ALERT_EMAIL_INVALID_MESSAGE);

/** Adresse normalisée, ou null si elle n'est pas valide. */
export function normalizeAlertEmail(value: unknown): string | null {
  const r = alertEmailAddressSchema.safeParse(value);
  return r.success ? r.data : null;
}

/** Mise à jour partielle des réglages d'e-mail : `to: null` ou vide efface l'adresse. */
export const alertEmailUpdateSchema = z
  .object({ enabled: z.boolean().optional(), to: z.string().nullable().optional() })
  .strict()
  .refine((v) => v.enabled !== undefined || v.to !== undefined, "Aucun réglage à enregistrer.");
export type AlertEmailUpdate = z.infer<typeof alertEmailUpdateSchema>;

/** Réglages d'e-mail d'un site, tels que l'API les renvoie. */
export interface AlertEmailSettings {
  enabled: boolean;
  to: string | null;
}
export const DEFAULT_ALERT_EMAIL_SETTINGS: AlertEmailSettings = { enabled: false, to: null };

/**
 * Applique une mise à jour aux réglages actuels. Renvoie le résultat, ou le message d'erreur français : une adresse non
 * vide mais invalide est refusée, et activer sans adresse valide aussi.
 */
export function mergeEmailSettings(current: AlertEmailSettings, update: AlertEmailUpdate): { value: AlertEmailSettings } | { error: string } {
  let to = current.to;
  if (update.to !== undefined) {
    const raw = update.to;
    if (raw === null || (!/[\r\n]/.test(raw) && raw.trim() === "")) to = null;
    else {
      const normalized = normalizeAlertEmail(raw);
      if (!normalized) return { error: ALERT_EMAIL_INVALID_MESSAGE };
      to = normalized;
    }
  }
  const enabled = update.enabled ?? current.enabled;
  if (enabled && !to) return { error: ALERT_EMAIL_INVALID_MESSAGE };
  return { value: { enabled, to } };
}

// ── Sélection des alertes ─────────────────────────────────────

export type MailSwitches = Record<AlertSwitchKey | "enabled", boolean>;

/** Vrai si les interrupteurs du site laissent passer ce type d'alerte (même règle que la collecte WhatsApp). */
export function kindAllowed(kind: string, ruleEnabled: boolean | null, sw: MailSwitches): boolean {
  if (!sw.enabled) return false;
  if (kind === "custom") return ruleEnabled !== false; // règle supprimée (null) : on laisse passer
  const key = ALERT_KIND_SWITCH[kind as Exclude<SeoAlertKind, "custom">];
  return key ? sw[key] : false;
}

export const DEFAULT_MAIL_SWITCHES: MailSwitches = DEFAULT_SITE_ALERT_SETTINGS;

export interface MailAlert {
  id: string;
  kind: string;
  title: string;
  severity: string;
  detail: string;
  firstSeenAt: Date;
  dedupKey: string;
  /** `enabled` de la règle personnalisée ; null quand l'alerte n'a pas (ou plus) de règle. */
  ruleEnabled: boolean | null;
}

export interface MailLog {
  dedupKey: string;
  status: string;
  attempts: number;
  updatedAt: Date;
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

export interface HandledAlerts {
  /** Alertes déjà parties par e-mail (clé individuelle ou ligne de débordement). */
  sent: Set<string>;
  /** Alertes à laisser de côté pour l'instant : échec récent (moins de RETRY_DELAY_MS) ou trop d'essais (MAX_ATTEMPTS). */
  blocked: Set<string>;
  /** Essais déjà faits par clé de journal (pour information des tests). */
  attempts: Map<string, number>;
}

/**
 * Lit les journaux d'e-mail : ce qui est parti, et ce qui ne doit pas être retenté tout de suite. `startedAt` : début de l'épisode de
 * chaque alerte ; une ligne de débordement plus ancienne parle de l'épisode d'avant (alerte réarmée depuis) et ne compte pas.
 */
export function summarizeLogs(logs: readonly MailLog[], now: Date, retryDelayMs: number, maxAttempts: number, startedAt?: ReadonlyMap<string, Date>): HandledAlerts {
  const sent = new Set<string>();
  const blocked = new Set<string>();
  const attempts = new Map<string, number>();
  for (const log of logs) {
    const current = (id: string): boolean => !(log.updatedAt < (startedAt?.get(id) ?? log.updatedAt));
    const ids = log.dedupKey.startsWith(MAIL_MORE_PREFIX) ? mailOverflowIds(log.dedupKey).filter(current) : log.dedupKey.startsWith(MAIL_BATCH_PREFIX) ? [] : [log.dedupKey.slice(MAIL_PREFIX.length)];
    if (!ids.length) continue;
    attempts.set(log.dedupKey, log.attempts);
    if (log.status === "SENT") {
      for (const id of ids) sent.add(id);
    } else if (log.attempts >= maxAttempts || now.getTime() - log.updatedAt.getTime() < retryDelayMs) {
      for (const id of ids) blocked.add(id);
    }
  }
  for (const id of sent) blocked.delete(id);
  return { sent, blocked, attempts };
}

/**
 * Alertes à envoyer : types autorisés, récentes, ni envoyées ni en attente d'un réessai, ni hausses du trafic (jamais
 * poussées, voir SILENT_ALERT_WHERE) ; triées gravité puis ancienneté.
 */
export function selectAlerts(alerts: readonly MailAlert[], handled: HandledAlerts, sw: MailSwitches, now: Date): MailAlert[] {
  const since = now.getTime() - MAX_AGE_MS;
  return alerts
    .filter(
      (a) => a.firstSeenAt.getTime() >= since && !isSilentAlert(a) && kindAllowed(a.kind, a.ruleEnabled, sw) && !handled.sent.has(a.id) && !handled.blocked.has(a.id),
    )
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1) || a.firstSeenAt.getTime() - b.firstSeenAt.getTime() || a.dedupKey.localeCompare(b.dedupKey));
}

export interface MailPlan {
  /** Alertes détaillées ; l'ordinateur et le mobile d'un même mot-clé se suivent et tiennent sur une ligne. */
  individual: MailAlert[];
  overflow: MailAlert[];
  /** Alertes résumées par la ligne de débordement (la clé n'en liste que 100 au plus). */
  overflowListed: MailAlert[];
}

/** Au plus MAX_INDIVIDUAL lignes détaillées (une par mot-clé pour les baisses), le reste dans une seule ligne. */
export function planBatch(selected: readonly MailAlert[]): MailPlan {
  const groups = groupByKeyword(selected);
  const individual = groups.slice(0, MAX_INDIVIDUAL).flat();
  const overflow = groups.slice(MAX_INDIVIDUAL).flat();
  return { individual, overflow, overflowListed: overflow.slice(0, MAX_OVERFLOW_IDS) };
}

/** Faux quand la limite horaire d'e-mails du site est atteinte. */
export function underHourlyLimit(sentLastHour: number): boolean {
  return sentLastHour < MAX_EMAILS_PER_HOUR;
}

// ── Texte de l'e-mail ─────────────────────────────────────────

const truncate = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

function formatValue(v: AlertDetailValue | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "oui" : "non";
  return String(v);
}

function detailLine(detail: AlertDetail): string | null {
  if (detail.before === detail.after) return null; // rien à comparer, ou position inchangée (cannibalisation)
  const unit = detail.unit ? ` ${truncate(detail.unit, 20)}` : "";
  // Une position absente est une information : « 5 → hors du top 100 », jamais « 5 → — place ».
  const unranked = (v: AlertDetailValue | undefined): boolean => v === null && detail.unit === "place";
  const before = unranked(detail.before) ? "hors du top 100" : formatValue(detail.before);
  const after = unranked(detail.after) ? "hors du top 100" : `${formatValue(detail.after)}${unit}`;
  return truncate(`${before} → ${after}`, 200);
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** Lien vers la liste des alertes du site, ou null sans adresse d'application. */
export function alertsLink(appUrl: string | null | undefined, siteId: string): string | null {
  const base = appUrl?.trim();
  return base ? `${trimSlash(base)}/seo/${encodeURIComponent(siteId)}/alertes` : null;
}

export const EMAIL_FOOTER =
  "Vous recevez ce message parce que les alertes par e-mail sont activées pour ce site. Pour ne plus les recevoir, ouvrez les Paramètres des alertes du site (Alertes SEO) et décochez « Recevoir aussi les alertes par e-mail ».";

/** Objet et corps (texte brut, vouvoiement, sans emoji) du message groupé d'un site. */
export function buildAlertEmail(input: { siteId: string; siteName: string; plan: MailPlan; appUrl?: string | null }): { subject: string; text: string } {
  const { individual, overflowListed } = input.plan;
  const groups = groupByKeyword(individual);
  const total = groups.length + overflowListed.length;
  const siteName = truncate(input.siteName, 80);
  const subject = `Alertes SEO — ${siteName} (${total})`;

  const lines: string[] = ["Bonjour,", "", total > 1 ? `Mission Control a relevé ${total} alertes SEO sur le site ${siteName}.` : `Mission Control a relevé une alerte SEO sur le site ${siteName}.`, ""];
  groups.forEach((group, i) => {
    const a = group[0]!;
    const label = ALERT_SEVERITY_LABELS[a.severity as AlertSeverity] ?? ALERT_SEVERITY_LABELS.warning;
    const aggravated = group.some((g) => isAggravated(g, "mailedAt"));
    if (aggravated && a.kind === "position_drop_batch") {
      lines.push(`${i + 1}. ${label} — ${aggravatedBatchTitle(a.detail)}`);
      return;
    }
    if (group.length > 1 || aggravated) {
      lines.push(`${i + 1}. ${label} — ${truncate(keywordTitle(parseAlertDetail(a.detail).keyword ?? a.title, group, aggravated), 200)}`);
      return;
    }
    lines.push(`${i + 1}. ${label} — ${truncate(a.title, 140)}`);
    const detail = detailLine(parseAlertDetail(a.detail));
    if (detail) lines.push(`   ${detail}`);
  });
  if (overflowListed.length) {
    const n = overflowListed.length;
    lines.push("", `…et ${n} ${n > 1 ? "autres alertes" : "autre alerte"}.`);
  }
  const link = alertsLink(input.appUrl, input.siteId);
  if (link) lines.push("", `Consulter les alertes : ${link}`);
  lines.push("", "Cordialement,", "Mission Control", "", "--", EMAIL_FOOTER, "");
  return { subject, text: lines.join("\n") };
}

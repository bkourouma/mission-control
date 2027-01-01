/**
 * Contrat des alertes SEO (F8). TypeScript pur : aucun import de Prisma ni de Node, utilisable côté serveur ET navigateur.
 * Il fixe les types d'alerte, les statuts, les schémas des réglages par site et des règles personnalisées, le format de
 * `SeoAlert.detail` et les clés de dédoublonnage. Le moteur (évaluation, enregistrement, envoi) et les écrans s'y appuient.
 *
 * Les dates « jour » sont des textes AAAA-MM-JJ, les instants des textes ISO 8601 (rien de non sérialisable ne sort d'ici).
 */
import { z } from "zod";

// ─────────────────────────────────────────────────────────────
// Types, sévérités, statuts
// ─────────────────────────────────────────────────────────────

/** Les règles actives par défaut (cahier des charges F8, puis ajouts), dans l'ordre d'affichage. */
export const DEFAULT_ALERT_KINDS = [
  "page_error",
  // Page importante exclue de l'index de Google (d'après la dernière inspection Search Console enregistrée).
  "page_not_indexed",
  "position_drop",
  // Salve de chutes brutales simultanées sur le même relevé (anomalie probable de collecte, d'indexation ou pénalité globale).
  "position_drop_batch",
  "leave_top10",
  "new_keywords",
  "traffic_drop",
  "new_blocking_issue",
  "competitor_ahead",
  // Une autre page du site se classe à la place de la page cible ou co-classe dans la même SERP (hypothèse, jamais une certitude).
  "cannibalisation",
  "traffic_anomaly",
] as const;

/** Tous les types d'alerte enregistrés : les types par défaut, les alertes personnalisées et le récapitulatif du lundi. */
export const ALERT_KINDS = [...DEFAULT_ALERT_KINDS, "custom", "digest"] as const;
export type SeoAlertKind = (typeof ALERT_KINDS)[number];
export type DefaultAlertKind = (typeof DEFAULT_ALERT_KINDS)[number];

export const ALERT_KIND_LABELS: Record<SeoAlertKind, string> = {
  page_error: "Page importante en erreur",
  page_not_indexed: "Page importante non indexée",
  position_drop: "Chute de position",
  position_drop_batch: "Chute groupée de positions",
  leave_top10: "Sortie du top 10",
  new_keywords: "Nouveaux mots-clés dans le top 10",
  traffic_drop: "Baisse du trafic",
  new_blocking_issue: "Nouveau problème bloquant",
  competitor_ahead: "Concurrent passé devant",
  cannibalisation: "Cannibalisation possible",
  traffic_anomaly: "Variation inhabituelle du trafic",
  custom: "Alerte personnalisée",
  digest: "Récapitulatif hebdomadaire",
};

export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const ALERT_SEVERITY_LABELS: Record<AlertSeverity, string> = { info: "Information", warning: "À surveiller", critical: "Critique" };

/** Ouverte (nouvelle), vue (lue, pas encore traitée), résolue (à la main, ou par le moteur quand la condition disparaît). */
export const ALERT_STATUSES = ["OPEN", "SEEN", "RESOLVED"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = { OPEN: "Ouverte", SEEN: "Vue", RESOLVED: "Résolue" };

/**
 * Alertes visibles dans l'écran des alertes mais jamais poussées, ni par WhatsApp ni par e-mail : les hausses inhabituelles
 * du trafic (variation inhabituelle en gravité « Information », voir anomaly.ts). Tous les autres types, et les baisses,
 * partent comme avant. Filtre Prisma (`NOT: SILENT_ALERT_WHERE`) et prédicat pur équivalent.
 */
export const SILENT_ALERT_WHERE = { kind: "traffic_anomaly", severity: "info" } as const;

export function isSilentAlert(alert: { kind: string; severity: string }): boolean {
  return alert.kind === SILENT_ALERT_WHERE.kind && alert.severity === SILENT_ALERT_WHERE.severity;
}

export function isAlertKind(value: unknown): value is SeoAlertKind {
  return typeof value === "string" && (ALERT_KINDS as readonly string[]).includes(value);
}

export function isDefaultAlertKind(kind: string): kind is DefaultAlertKind {
  return (DEFAULT_ALERT_KINDS as readonly string[]).includes(kind);
}

// ─────────────────────────────────────────────────────────────
// Réglages d'un site (SeoSiteAlertSettings)
// ─────────────────────────────────────────────────────────────

/** Interrupteurs des règles par défaut, du récapitulatif et du rappel des tâches. */
export const ALERT_SWITCH_KEYS = [
  "pageError",
  "positionDrop",
  "leaveTop10",
  "newKeywords",
  "trafficDrop",
  "newBlockingIssue",
  "competitorAhead",
  "cannibalisation",
  "weeklyDigest",
  "taskReminders",
] as const;
export type AlertSwitchKey = (typeof ALERT_SWITCH_KEYS)[number];

/** Interrupteur qui gouverne chaque type d'alerte. Les alertes personnalisées dépendent de leur propre case « active ». */
export const ALERT_KIND_SWITCH: Record<Exclude<SeoAlertKind, "custom">, AlertSwitchKey> = {
  page_error: "pageError",
  // Pas d'interrupteur dédié (schéma figé) : partage celui des pages importantes en erreur.
  page_not_indexed: "pageError",
  position_drop: "positionDrop",
  // Pas d'interrupteur dédié (schéma figé) : partage celui de la chute de position.
  position_drop_batch: "positionDrop",
  leave_top10: "leaveTop10",
  new_keywords: "newKeywords",
  traffic_drop: "trafficDrop",
  new_blocking_issue: "newBlockingIssue",
  competitor_ahead: "competitorAhead",
  cannibalisation: "cannibalisation",
  // Pas d'interrupteur dédié (schéma figé) : partage celui de la baisse de trafic.
  traffic_anomaly: "trafficDrop",
  digest: "weeklyDigest",
};

/** Vrai si le type d'alerte est désactivé dans les réglages du site (interrupteur global ou interrupteur du type coupé). */
export function isAlertKindDisabled(kind: SeoAlertKind, settings: Pick<SiteAlertSettings, "enabled" | AlertSwitchKey>): boolean {
  if (!settings.enabled) return true;
  if (kind === "custom") return false;
  return !settings[ALERT_KIND_SWITCH[kind]];
}

/** Liste des types d'alertes désactivés selon les réglages du site. */
export function disabledAlertKinds(settings: Pick<SiteAlertSettings, "enabled" | AlertSwitchKey>): SeoAlertKind[] {
  return ALERT_KINDS.filter((kind) => isAlertKindDisabled(kind, settings));
}

/** Textes de l'écran des réglages : un libellé et une phrase pour chaque interrupteur. */
export const ALERT_SWITCH_TEXTS: Record<AlertSwitchKey, { label: string; description: string }> = {
  pageError: {
    label: "Page importante en erreur",
    description:
      "L'accueil ou une page cible répond par une erreur (4xx, 5xx) après deux contrôles consécutifs. Couvre aussi l'accueil ou une page cible que Google exclut de son index, d'après la dernière inspection Search Console enregistrée.",
  },
  positionDrop: { label: "Chute de position", description: "Un mot-clé du top 10 perd au moins le nombre de places choisi, au relevé hebdomadaire." },
  leaveTop10: { label: "Sortie du top 10", description: "Un mot-clé prioritaire sort du top 10, au relevé hebdomadaire." },
  newKeywords: { label: "Nouveaux mots-clés dans le top 10", description: "Des requêtes entrent dans le top 10 de Google cette semaine (message hebdomadaire)." },
  trafficDrop: {
    label: "Baisse et variations inhabituelles du trafic",
    description:
      "Les clics de la dernière semaine baissent fortement par rapport à la moyenne des 4 semaines précédentes, ou un jour s'écarte nettement du même jour de semaine des 8 semaines précédentes (clics ou impressions). Seules les baisses sont envoyées par WhatsApp et par e-mail ; les hausses inhabituelles restent visibles dans la liste des alertes.",
  },
  newBlockingIssue: { label: "Nouveau problème bloquant", description: "Le dernier audit détecte un problème de sévérité « erreur » absent de l'audit précédent." },
  competitorAhead: { label: "Concurrent passé devant", description: "Un concurrent suivi dépasse votre site sur un mot-clé prioritaire, au relevé hebdomadaire." },
  cannibalisation: {
    label: "Cannibalisation possible",
    description:
      "Sur deux relevés de suite, Google classe une autre page du site que la page cible d'un mot-clé, ou la place devant elle. Une seule alerte par mot-clé, appareils réunis. Hypothèse à vérifier, pas une certitude.",
  },
  weeklyDigest: { label: "Récapitulatif hebdomadaire", description: "Chaque lundi, après le relevé : répartition des positions, gains et pertes." },
  taskReminders: { label: "Échéances du plan d'actions", description: "Rappel la veille de l'échéance d'une tâche, puis en cas de retard." },
};

export const DEFAULT_PRIORITY_TAG = "prioritaire";

/** Valeurs par défaut d'un site (identiques à celles de la table). */
export const DEFAULT_SITE_ALERT_SETTINGS = {
  enabled: true,
  pageError: true,
  positionDrop: true,
  leaveTop10: true,
  newKeywords: true,
  trafficDrop: true,
  newBlockingIssue: true,
  competitorAhead: true,
  cannibalisation: true,
  weeklyDigest: true,
  taskReminders: true,
  positionDropPlaces: 5,
  cannibalisationPlaces: 10,
  trafficDropPct: 30,
  trafficMinClicks: 20,
  newKeywordMinImpressions: 10,
  priorityTag: DEFAULT_PRIORITY_TAG,
} as const;

const tagText = z
  .string()
  .trim()
  .min(1, "L'étiquette est obligatoire.")
  .max(40, "L'étiquette est trop longue (40 caractères au plus).")
  .transform((t) => t.toLowerCase());

const settingsFields = {
  enabled: z.boolean(),
  pageError: z.boolean(),
  positionDrop: z.boolean(),
  leaveTop10: z.boolean(),
  newKeywords: z.boolean(),
  trafficDrop: z.boolean(),
  newBlockingIssue: z.boolean(),
  competitorAhead: z.boolean(),
  cannibalisation: z.boolean(),
  weeklyDigest: z.boolean(),
  taskReminders: z.boolean(),
  positionDropPlaces: z.number().int("Entier attendu.").min(1, "Au moins 1 place.").max(100, "100 places au plus."),
  cannibalisationPlaces: z.number().int("Entier attendu.").min(1, "Au moins 1 place.").max(100, "100 places au plus."),
  trafficDropPct: z.number().int("Entier attendu.").min(1, "Au moins 1 %.").max(100, "100 % au plus."),
  trafficMinClicks: z.number().int("Entier attendu.").min(0, "Zéro au minimum.").max(1_000_000, "Valeur trop grande."),
  newKeywordMinImpressions: z.number().int("Entier attendu.").min(0, "Zéro au minimum.").max(1_000_000, "Valeur trop grande."),
  priorityTag: tagText,
};

/** Réglages complets d'un site (lecture). */
export const siteAlertSettingsSchema = z.strictObject(settingsFields);
export type SiteAlertSettings = z.infer<typeof siteAlertSettingsSchema>;

/** Mise à jour partielle : au moins un champ, aucun champ inconnu. */
export const siteAlertSettingsUpdateSchema = z
  .strictObject(settingsFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun réglage à enregistrer." });
export type SiteAlertSettingsUpdate = z.infer<typeof siteAlertSettingsUpdateSchema>;

// ─────────────────────────────────────────────────────────────
// Règles personnalisées (SeoAlertRule)
// ─────────────────────────────────────────────────────────────

/** 10 règles personnalisées au plus par site (contrôle applicatif : la base ne l'impose pas). */
export const MAX_ALERT_RULES_PER_SITE = 10;

/** Vrai si le site peut encore recevoir une règle (`existing` = nombre de règles déjà enregistrées, actives ou non). */
export function canAddAlertRule(existing: number): boolean {
  return Number.isInteger(existing) && existing >= 0 && existing < MAX_ALERT_RULES_PER_SITE;
}

export const ALERT_RULE_TARGETS = ["keyword", "tag"] as const;
export type AlertRuleTarget = (typeof ALERT_RULE_TARGETS)[number];
export const ALERT_RULE_TARGET_LABELS: Record<AlertRuleTarget, string> = { keyword: "Un mot-clé", tag: "Les mots-clés d'une étiquette" };

export const ALERT_RULE_CONDITIONS = ["drop", "gain", "enter_top", "leave_top"] as const;
export type AlertRuleCondition = (typeof ALERT_RULE_CONDITIONS)[number];
export const ALERT_RULE_CONDITION_LABELS: Record<AlertRuleCondition, string> = {
  drop: "Perd N places ou plus",
  gain: "Gagne N places ou plus",
  enter_top: "Entre dans le top N",
  leave_top: "Sort du top N",
};

export const ALERT_RULE_DEVICES = ["desktop", "mobile"] as const;
export type AlertRuleDevice = (typeof ALERT_RULE_DEVICES)[number];

const ruleFields = {
  name: z.string().trim().min(1, "Le nom est obligatoire.").max(80, "Le nom est trop long (80 caractères au plus)."),
  target: z.enum(ALERT_RULE_TARGETS, { error: "Cible inconnue." }),
  keywordId: z.string().trim().min(1).max(64).nullable().optional(),
  tag: tagText.nullable().optional(),
  condition: z.enum(ALERT_RULE_CONDITIONS, { error: "Condition inconnue." }),
  threshold: z.number().int("Entier attendu.").min(1, "Au moins 1.").max(100, "100 au plus."),
  /** Null ou absent = les deux appareils. */
  device: z.enum(ALERT_RULE_DEVICES, { error: "Appareil inconnu." }).nullable().optional(),
  enabled: z.boolean(),
};

/** La cible détermine le champ qui doit être renseigné ; l'autre doit rester vide. */
function checkTarget(v: { target?: AlertRuleTarget; keywordId?: string | null; tag?: string | null }, ctx: z.RefinementCtx, strict: boolean): void {
  if (v.target === "keyword") {
    if (!v.keywordId) ctx.addIssue({ code: "custom", path: ["keywordId"], message: "Choisissez un mot-clé." });
    if (v.tag) ctx.addIssue({ code: "custom", path: ["tag"], message: "Une règle sur un mot-clé n'a pas d'étiquette." });
  } else if (v.target === "tag") {
    if (!v.tag) ctx.addIssue({ code: "custom", path: ["tag"], message: "Choisissez une étiquette." });
    if (v.keywordId) ctx.addIssue({ code: "custom", path: ["keywordId"], message: "Une règle sur une étiquette n'a pas de mot-clé." });
  } else if (strict) {
    ctx.addIssue({ code: "custom", path: ["target"], message: "Cible inconnue." });
  }
}

/** Création d'une règle (« active » par défaut). */
export const alertRuleCreateSchema = z
  .strictObject({ ...ruleFields, enabled: ruleFields.enabled.default(true) })
  .superRefine((v, ctx) => checkTarget(v, ctx, true));
export type AlertRuleCreate = z.infer<typeof alertRuleCreateSchema>;

/** Mise à jour partielle : si la cible est modifiée, le champ correspondant doit l'être aussi. */
export const alertRuleUpdateSchema = z
  .strictObject(ruleFields)
  .partial()
  .superRefine((v, ctx) => {
    if (Object.keys(v).length === 0) ctx.addIssue({ code: "custom", message: "Aucune modification à enregistrer." });
    checkTarget(v, ctx, false);
  });
export type AlertRuleUpdate = z.infer<typeof alertRuleUpdateSchema>;

/** Règle telle qu'elle circule entre le serveur et les écrans. */
export interface SeoAlertRuleDto {
  id: string;
  siteId: string;
  name: string;
  target: AlertRuleTarget;
  keywordId: string | null;
  tag: string | null;
  condition: AlertRuleCondition;
  threshold: number;
  device: AlertRuleDevice | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Phrase lisible d'une règle : « Perd 5 places ou plus (mobile) », « Entre dans le top 10 ». */
export function describeAlertRule(rule: Pick<SeoAlertRuleDto, "condition" | "threshold" | "device">): string {
  const n = rule.threshold;
  const base =
    rule.condition === "drop"
      ? `Perd ${n} place${n > 1 ? "s" : ""} ou plus`
      : rule.condition === "gain"
        ? `Gagne ${n} place${n > 1 ? "s" : ""} ou plus`
        : rule.condition === "enter_top"
          ? `Entre dans le top ${n}`
          : `Sort du top ${n}`;
  return rule.device ? `${base} (${rule.device === "mobile" ? "mobile" : "ordinateur"})` : base;
}

// ─────────────────────────────────────────────────────────────
// Alerte enregistrée
// ─────────────────────────────────────────────────────────────

/** Valeur d'un « avant / après » : un nombre (position, clics, score), un texte (code HTTP, URL) ou rien. */
export type AlertDetailValue = string | number | boolean | null;

const detailValue = z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()]);

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CANNIBALISATION_REASONS = ["wrong_target_persistent", "page_changed", "intra_serp_co_ranking"] as const;
export type CannibalisationReason = (typeof CANNIBALISATION_REASONS)[number];

/** Pourquoi une alerte a été résolue automatiquement (affiché dans la carte ; jamais envoyé). */
export const RESOLVED_CAUSES = ["recovered", "relapse", "unconfirmed", "duplicate", "handled", "untracked", "not_ranked", "too_low"] as const;
export type ResolvedCause = (typeof RESOLVED_CAUSES)[number];
export const RESOLVED_CAUSE_TEXTS: Record<ResolvedCause, string> = {
  recovered: "Position rétablie sur deux relevés.",
  relapse: "La position était revenue, puis une nouvelle baisse a été confirmée : elle a sa propre alerte.",
  unconfirmed: "Retirée : aucun second relevé ne confirme cette baisse.",
  duplicate: "Retirée : une autre alerte ouverte couvre déjà la même situation.",
  handled: "Retirée : vous aviez déjà résolu une alerte pour cette même baisse.",
  untracked: "Mot-clé plus suivi, sans page cible ou plus relevé sur cet appareil.",
  not_ranked: "Retirée : le site n'est plus classé sur ce mot-clé, c'est l'alerte de chute qui le suit.",
  too_low: "Retirée : le mot-clé partait de trop loin (au-delà de la 30e place) pour conclure.",
};

/**
 * Format de `SeoAlert.detail` (texte JSON). Tout est facultatif : chaque type d'alerte remplit ce qui le concerne.
 *  - `before` / `after` : la valeur principale avant et après (position 4 → 12, clics 320 → 180, code 200 → 503) ;
 *  - `current` : dernière position observée lors des passages suivants (`keepKeys`), sans modifier `before`/`after`/`title` ;
 *  - `beforeWeek` / `weekStart` : semaines de référence (AAAA-MM-JJ) comparées pour les alertes de positions ;
 *  - `unit` : unité de la valeur (« place », « clic », « % ») ;
 *  - `device`, `page`, `keyword` : l'objet concerné ;
 *  - `targetPage`, `url`, `previousUrl`, `reason` : contexte structuré des alertes de cannibalisation ;
 *  - `items` : lignes détaillées d'une alerte groupée (chute groupée, nouveaux mots-clés, pages d'un problème, récapitulatif) ;
 *  - `note` : phrase d'explication courte, sans secret ni donnée personnelle ;
 *  - `awaitingConfirmation` : chute brutale vue une seule semaine, le relevé suivant doit la confirmer avant d'agir ;
 *  - `resolvedCause` : motif de la résolution automatique ;
 *  - `appearedAt` : date d'apparition d'origine d'une alerte aggravée ou rouverte avec un nouveau message (`firstSeenAt` repart alors à
 *    la date de l'envoi, que lisent les fenêtres d'envoi et l'autopilote) ;
 *  - `announcedAt` / `mailedAt` : date du message WhatsApp / de l'e-mail qui avait déjà annoncé une alerte aggravée depuis : le
 *    nouveau message dit alors qu'elle s'aggrave, sans répéter l'annonce ;
 *  - `announcedRank` : position annoncée par ce message (voir `rankOf` dans `keyword-lines.ts`) ; si la nouvelle n'est pas pire, le
 *    message dit « se confirme » ;
 *  - `criticalNotified` : alerte déjà envoyée comme critique, puis ramenée à « à surveiller » ; si elle redevient critique, rien ne repart.
 */
export const alertDetailSchema = z.strictObject({
  before: detailValue.optional(),
  after: detailValue.optional(),
  current: detailValue.optional(),
  beforeWeek: isoDay.optional(),
  weekStart: isoDay.optional(),
  unit: z.string().max(20).optional(),
  device: z.enum(ALERT_RULE_DEVICES).optional(),
  page: z.string().max(2000).optional(),
  keyword: z.string().max(300).optional(),
  targetPage: z.string().max(2000).optional(),
  url: z.string().max(2000).optional(),
  previousUrl: z.string().max(2000).nullable().optional(),
  reason: z.enum(CANNIBALISATION_REASONS).optional(),
  items: z
    .array(
      z.strictObject({
        label: z.string().max(300),
        keywordId: z.string().max(64).optional(),
        query: z.string().max(300).optional(),
        before: detailValue.optional(),
        after: detailValue.optional(),
      }),
    )
    .max(50)
    .optional(),
  note: z.string().max(500).optional(),
  awaitingConfirmation: z.boolean().optional(),
  resolvedCause: z.enum(RESOLVED_CAUSES).optional(),
  appearedAt: z.iso.datetime().optional(),
  announcedAt: z.iso.datetime().optional(),
  mailedAt: z.iso.datetime().optional(),
  announcedRank: z.number().finite().optional(),
  criticalNotified: z.boolean().optional(),
  /**
   * Alerte « Page importante non indexée » seulement. `returnedToIndex` : posé sur une alerte RÉSOLUE automatiquement quand
   * une inspection a vu la page de nouveau indexée (c'est ce qui autorise un nouveau message si l'exclusion revient).
   * `reentry` : posé sur l'alerte rouverte après ce retour dans l'index (le texte dit « de nouveau exclue »).
   */
  returnedToIndex: z.boolean().optional(),
  reentry: z.boolean().optional(),
});
export type AlertDetail = z.infer<typeof alertDetailSchema>;

/** Lit `SeoAlert.detail` sans jamais lever d'exception : un texte illisible ou hors format donne un détail vide. */
export function parseAlertDetail(raw: string | null | undefined): AlertDetail {
  if (!raw) return {};
  try {
    const parsed = alertDetailSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/**
 * Date d'apparition d'une alerte, la même partout (carte, rapports, chat) : celle du premier constat, même si `firstSeenAt` est reparti
 * depuis pour envoyer un nouveau message.
 */
export function appearedAtOf(row: { firstSeenAt: Date; detail: string }): Date {
  const origin = parseAlertDetail(row.detail).appearedAt;
  return origin ? new Date(origin) : row.firstSeenAt;
}

/** Texte JSON à enregistrer dans `SeoAlert.detail` ; lève si le détail est hors format (erreur de programmation). */
export function serializeAlertDetail(detail: AlertDetail): string {
  return JSON.stringify(alertDetailSchema.parse(detail));
}

/** Alerte telle qu'elle circule entre le serveur et les écrans. */
export interface SeoAlertDto {
  id: string;
  siteId: string;
  kind: SeoAlertKind;
  subject: string;
  title: string;
  detail: AlertDetail;
  severity: AlertSeverity;
  status: AlertStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  notifiedAt: string | null;
  autoResolved: boolean;
  ruleId: string | null;
}

/** Changement de statut à la main (route PATCH). */
export const alertStatusUpdateSchema = z.strictObject({ status: z.enum(ALERT_STATUSES, { error: "Statut inconnu." }) });
export type AlertStatusUpdate = z.infer<typeof alertStatusUpdateSchema>;

/** Filtres de la liste (paramètres d'URL) ; une valeur absente ne filtre pas. */
export const alertListQuerySchema = z.strictObject({
  status: z.enum(ALERT_STATUSES).optional(),
  kind: z.enum(ALERT_KINDS).optional(),
  severity: z.enum(ALERT_SEVERITIES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type AlertListQuery = z.infer<typeof alertListQuerySchema>;

/** Alertes qui comptent pour le compteur d'une carte de site : ouvertes seulement. */
export function countsAsOpen(status: AlertStatus): boolean {
  return status === "OPEN";
}

// ─────────────────────────────────────────────────────────────
// Clés de dédoublonnage
// ─────────────────────────────────────────────────────────────
//
// Une clé identifie UNE situation : elle sert à la fois de `SeoAlert.dedupKey` (unique en base) et de `PendingAlert.key` du
// moteur WhatsApp (une même clé n'est jamais envoyée deux fois). Elle commence toujours par « seo: » et le site, ne contient
// aucun « : » dans ses morceaux variables (ils sont encodés) et ne dépend que de ses paramètres : c'est une fonction pure.
//
// Règle de durée de vie : la clé change quand la situation change (autre semaine de relevé, autre audit, autre incident),
// pas à chaque passage du moteur. Une situation qui dure garde sa clé : elle est mise à jour (lastSeenAt), pas dupliquée.

/** Morceau variable d'une clé : minuscules, espaces retirés aux bords, « : » et caractères spéciaux encodés. */
export function keyPart(value: string): string {
  return encodeURIComponent(value.trim().toLowerCase()).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Page en erreur. `since` = jour (AAAA-MM-JJ) où l'incident a commencé : une panne qui se répète un autre jour est une
 * nouvelle situation, une panne qui dure ne ré-alerte pas.
 */
export function pageErrorKey(o: { siteId: string; url: string; since: string }): string {
  return `seo:page_error:${o.siteId}:${keyPart(o.url)}:${o.since}`;
}

/**
 * Page importante non indexée : une alerte par page, tant que Google l'exclut de son index. Pas de date dans la clé : une
 * exclusion qui dure (inspection après inspection) garde la même alerte, mise à jour, jamais dupliquée.
 */
export function pageNotIndexedKey(o: { siteId: string; url: string }): string {
  return `seo:page_not_indexed:${o.siteId}:${keyPart(o.url)}`;
}

/** Chute de position. `weekStart` = lundi (AAAA-MM-JJ) du relevé qui constate la chute. */
export function positionDropKey(o: { siteId: string; keywordId: string; device: AlertRuleDevice; weekStart: string }): string {
  return `seo:position_drop:${o.siteId}:${o.keywordId}:${o.device}:${o.weekStart}`;
}

/** Chute groupée de positions sur un même relevé (`device`, `weekStart`). */
export function positionDropBatchKey(o: { siteId: string; device: AlertRuleDevice; weekStart: string }): string {
  return `seo:position_drop_batch:${o.siteId}:${o.device}:${o.weekStart}`;
}

/** Sortie du top 10 d'un mot-clé prioritaire, au relevé de la semaine `weekStart`. */
export function leaveTop10Key(o: { siteId: string; keywordId: string; device: AlertRuleDevice; weekStart: string }): string {
  return `seo:leave_top10:${o.siteId}:${o.keywordId}:${o.device}:${o.weekStart}`;
}

/** Concurrent passé devant (`domain` = le concurrent), au relevé de la semaine `weekStart`. */
export function competitorAheadKey(o: { siteId: string; keywordId: string; device: AlertRuleDevice; domain: string; weekStart: string }): string {
  return `seo:competitor_ahead:${o.siteId}:${o.keywordId}:${o.device}:${keyPart(o.domain)}:${o.weekStart}`;
}

/**
 * Cannibalisation possible : UNE alerte par mot-clé, appareils réunis (`changeDate` = lundi de la 1re semaine où la situation est
 * constatée). Tant qu'elle est ouverte, l'alerte garde sa clé, même si la situation change (voir `alert-episodes.ts`). Les clés
 * d'avant portent un appareil à la place de « tous ».
 */
export function cannibalisationKey(o: { siteId: string; keywordId: string; changeDate: string }): string {
  return `seo:cannibalisation:${o.siteId}:${o.keywordId}:tous:${o.changeDate}`;
}

/** Nouveaux mots-clés dans le top 10 : UN message par semaine et par site (les requêtes sont dans `detail.items`). */
export function newKeywordsKey(o: { siteId: string; weekStart: string }): string {
  return `seo:new_keywords:${o.siteId}:${o.weekStart}`;
}

/** Baisse de trafic : une alerte par semaine et par site. */
export function trafficDropKey(o: { siteId: string; weekStart: string }): string {
  return `seo:traffic_drop:${o.siteId}:${o.weekStart}`;
}

/** Nouveau problème bloquant : une alerte par audit et par contrôle (les pages touchées sont dans `detail.items`). */
export function newBlockingIssueKey(o: { siteId: string; auditId: string; checkId: string }): string {
  return `seo:new_blocking_issue:${o.siteId}:${o.auditId}:${keyPart(o.checkId)}`;
}

/** Variation inhabituelle du trafic : une alerte par jour évalué (AAAA-MM-JJ) et par métrique (« clicks » ou « impressions »). */
export function trafficAnomalyKey(o: { siteId: string; day: string; metric: "clicks" | "impressions" }): string {
  return `seo:traffic_anomaly:${o.siteId}:${o.day}:${keyPart(o.metric)}`;
}

/** Alerte personnalisée : par règle, mot-clé, appareil et semaine de relevé. */
export function customAlertKey(o: { siteId: string; ruleId: string; keywordId: string; device: AlertRuleDevice; weekStart: string }): string {
  return `seo:custom:${o.siteId}:${o.ruleId}:${o.keywordId}:${o.device}:${o.weekStart}`;
}

/** Récapitulatif du lundi : un par semaine et par site. */
export function digestKey(o: { siteId: string; weekStart: string }): string {
  return `seo:digest:${o.siteId}:${o.weekStart}`;
}

/**
 * Rappel d'une tâche du plan d'actions (envoyé par WhatsApp seulement, sans ligne SeoAlert).
 * `phase` : « due-soon » la veille de l'échéance, « overdue » après ; `dueDate` fait partie de la clé, donc une échéance
 * repoussée relance les rappels.
 */
export function taskReminderKey(o: { taskId: string; dueDate: string; phase: "due-soon" | "overdue" }): string {
  return `seo:task_${o.phase === "due-soon" ? "due_soon" : "overdue"}:${o.taskId}:${o.dueDate}`;
}

/**
 * Collecte des alertes SEO à envoyer par WhatsApp : alertes déjà enregistrées comme SeoAlert (OPEN) et pas encore
 * notifiées. Branché dans `collectAlerts` (moteur d'alertes) quand `settings.alertSeo` est activé ; l'envoi, le
 * dédoublonnage (AlertLog.dedupKey), les heures calmes et la limite horaire restent ceux du moteur.
 *
 * Mécanisme de notification : la collecte n'écrit PAS `notifiedAt`. Un envoi échoué serait perdu, car le moteur retente
 * depuis AlertLog en recollectant. À la place, chaque collecte commence par une SYNCHRONISATION : les alertes dont le
 * journal AlertLog est en statut SENT reçoivent `notifiedAt` (date du journal), ce qui les retire des collectes suivantes.
 *  - alerte individuelle : AlertLog.dedupKey = SeoAlert.dedupKey ;
 *  - débordement : AlertLog `seo:more:<n>:<id>.<id>…` envoyé => seules les alertes dont l'identifiant figure dans la clé
 *    (100 au plus ; les suivantes restent non notifiées pour un cycle ultérieur) sont marquées notifiées. La clé porte donc
 *    la liste exacte des alertes résumées : une nouvelle alerte qui change la clé ne peut jamais faire marquer, par erreur,
 *    des alertes qui ne sont pas parties.
 *
 * Avant le tri et le découpage, la collecte écarte ce que le moteur supprimera de toute façon (journal FAILED récent ou
 * après 3 essais) : ces alertes ne prennent pas la place de celles qui peuvent partir.
 *
 * Regroupement : au plus MAX_INDIVIDUAL alertes individuelles par cycle, les autres tiennent dans une seule ligne de
 * débordement. Tri par gravité (critique, à surveiller, information) puis ancienneté. Les cannibalisations d'un site partent
 * toujours dans UN seul message (même clé que le débordement, donc même suivi) : ce sont des hypothèses à vérifier ensemble.
 *
 * Branchés en fin de collecte, chacun dans son propre try/catch (une panne ne retire pas les autres alertes) :
 *  - `collectTaskReminders()` : tâches du plan d'actions proches de l'échéance ou en retard ;
 *  - `collectReportNotifications()` : rapports prêts, envoyés ou en échec ;
 *  - `collectReleaseCheckupReminders()` : points J+7 et J+28 des mises en ligne.
 */
import type { AlertSettings } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { collectTaskReminders } from "@/lib/seo/actions/reminders";
import { collectReportNotifications } from "@/lib/seo/reports/notifications";
import { collectReleaseCheckupReminders } from "@/lib/seo/releases/reminders";
import type { PendingAlert } from "@/lib/alerts/rules";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "@/lib/alerts/retry";
import { aggravatedBatchTitle, groupByKeyword, isAggravated, keywordTitle } from "./keyword-lines";
import { SINGLE_READING_TEXT } from "./rank-rules";
import { MAX_OVERFLOW_IDS, MORE_PREFIX, overflowIds, overflowKey } from "./overflow-key";
import { ALERT_KINDS, ALERT_KIND_SWITCH, DEFAULT_SITE_ALERT_SETTINGS, parseAlertDetail, SILENT_ALERT_WHERE, type AlertDetail, type AlertDetailValue, type AlertSeverity, type AlertSwitchKey, type SeoAlertKind } from "./types";

/** Durée de vie d'une situation à notifier si le moteur ne donne pas de borne (même valeur que le moteur). */
const DEFAULT_MAX_AGE_MS = 12 * 3_600_000;
/**
 * Une alerte de position « à surveiller » n'ouvre pas de message à elle seule : elle part avec le prochain message de son site (le
 * récapitulatif du lundi au plus tard). Close entre-temps, elle n'aura dérangé personne. Au-delà de ce délai, elle part seule. Une
 * critique part tout de suite, y compris quand elle aggrave une alerte déjà annoncée.
 */
const PATIENCE_MS = 7 * 86_400_000;
const PATIENT_KINDS: readonly SeoAlertKind[] = ["position_drop", "leave_top10", "cannibalisation"];
/** Une alerte de position jamais envoyée le reste tant qu'elle est ouverte, quelle que soit son ancienneté : voir `windowStart`. */
const LASTING_KINDS: readonly SeoAlertKind[] = [...PATIENT_KINDS, "position_drop_batch"];
/** Alertes individuelles par cycle ; le reste passe dans la ligne de débordement. */
const MAX_INDIVIDUAL = 5;
/** Alertes lues par cycle. */
const MAX_READ = 200;
/** Alertes non notifiées examinées à la synchronisation. */
const MAX_SYNC = 500;
const MAX_TITLE = 140;
/** Journaux FAILED examinés pour écarter les alertes supprimées par le moteur. */
const MAX_FAILED_LOGS = 500;

const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_ICON: Record<AlertSeverity, string> = { critical: "🔴", warning: "🟠", info: "ℹ️" };

const trimSlash = (url: string) => url.replace(/\/+$/, "");
const alertsLink = (appUrl: string, siteId: string) => `${trimSlash(appUrl)}/seo/${siteId}/alertes`;

function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

function formatValue(v: AlertDetailValue | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "oui" : "non";
  return String(v);
}

/** Ligne « avant → après » (avec l'unité) ; vide quand le détail n'en porte pas. */
export function detailLine(detail: AlertDetail): string | null {
  if (detail.before === detail.after) return null; // rien à comparer, ou position inchangée (cannibalisation)
  const unit = detail.unit ? ` ${truncate(detail.unit, 20)}` : "";
  // Une position absente est une information : « 5 → hors du top 100 », jamais « 5 → — place ».
  const unranked = (v: AlertDetailValue | undefined): boolean => v === null && detail.unit === "place";
  const before = unranked(detail.before) ? "hors du top 100" : formatValue(detail.before);
  const after = unranked(detail.after) ? "hors du top 100" : `${formatValue(detail.after)}${unit}`;
  return truncate(`${before} → ${after}`, 200);
}

/** Résumé synthétique d'une chute groupée (3 premiers mots-clés + reste éventuel) pour WhatsApp. */
export function batchSummaryLine(detail: AlertDetail): string | null {
  const items = detail.items ?? [];
  if (items.length === 0) return null;
  const head = items
    .slice(0, 3)
    .map((item) => {
      const name = truncate(item.query ?? item.label, 40);
      const before = formatValue(item.before);
      const after = item.after === null ? "hors top 100" : formatValue(item.after);
      return `${name} (${before} → ${after})`;
    })
    .join(", ");
  const more = items.length > 3 ? ` +${items.length - 3} autre${items.length - 3 > 1 ? "s" : ""}` : "";
  return truncate(`${head}${more}`, 220);
}

interface CollectedRow {
  id: string;
  siteId: string;
  siteName: string;
  kind?: string;
  dedupKey: string;
  subject: string;
  title: string;
  severity: string;
  detail: string;
  firstSeenAt: Date;
}

/** Texte d'une alerte individuelle : 2 ou 3 lignes (ou synthèse compacte pour une chute groupée), sans secret. */
export function alertText(row: Pick<CollectedRow, "siteId" | "siteName" | "title" | "severity" | "detail"> & { kind?: string }, appUrl: string): string {
  const icon = SEVERITY_ICON[row.severity as AlertSeverity] ?? SEVERITY_ICON.warning;
  const lines = [`${icon} ${truncate(row.siteName, 60)} — ${truncate(row.title, MAX_TITLE)}`];
  const parsed = parseAlertDetail(row.detail);
  if (row.kind === "position_drop_batch") {
    const summary = batchSummaryLine(parsed);
    if (summary) lines.push(summary);
    if (parsed.note) lines.push(truncate(parsed.note, 200));
  } else {
    const detail = detailLine(parsed);
    if (detail) lines.push(detail);
    if (isWaiting(row)) lines.push(SINGLE_READING_TEXT);
  }
  lines.push(alertsLink(appUrl, row.siteId));
  return lines.join("\n");
}

/** Chute brutale vue une seule semaine : le message le dit, avec la même phrase que la carte. */
const isWaiting = (row: { kind?: string; detail: string }): boolean => (row.kind === "position_drop" || row.kind === "leave_top10") && parseAlertDetail(row.detail).awaitingConfirmation === true;

/**
 * Message d'un mot-clé qui recule : une seule ligne pour les fiches de ses deux appareils, la plus grave donne l'icône. Sert aussi à une
 * aggravation, même sur un seul appareil : le message dit qu'elle s'aggrave.
 */
function keywordText(rows: readonly CollectedRow[], appUrl: string): string {
  const first = rows[0]!;
  const aggravated = rows.some((r) => isAggravated(r, "announcedAt"));
  return [
    `${SEVERITY_ICON[first.severity as AlertSeverity] ?? SEVERITY_ICON.warning} ${truncate(first.siteName, 60)} — ${truncate(keywordTitle(truncate(first.subject, 70), rows, aggravated), MAX_TITLE)}`,
    ...(rows.every(isWaiting) ? [SINGLE_READING_TEXT] : []),
    alertsLink(appUrl, first.siteId),
  ].join("\n");
}

/** Message unique des cannibalisations d'un site : le nombre, les premiers mots-clés et le lien. */
function cannibalisationsText(rows: readonly CollectedRow[], appUrl: string): string {
  const names = rows.slice(0, 3).map((r) => `« ${truncate(r.subject, 50)} »`).join(", ");
  const more = rows.length > 3 ? ` et ${rows.length - 3} autre${rows.length > 4 ? "s" : ""}` : "";
  return [
    `${SEVERITY_ICON.warning} ${truncate(rows[0]!.siteName, 60)} — Cannibalisation possible sur ${rows.length} mots-clés`,
    `${names}${more}. Hypothèse à vérifier : une autre page du site passe devant la page cible.`,
    alertsLink(appUrl, rows[0]!.siteId),
  ].join("\n");
}

/**
 * Baisse pas encore envoyée, mais dont le dernier relevé (`current`) est revenu près du niveau de départ : on n'annonce pas une chute qui
 * n'existe plus. Elle reste à l'écran ; si la position rechute, l'alerte est mise à jour et le message part.
 */
function isBack(r: Pick<CollectedRow, "kind" | "detail">, places: number): boolean {
  const { before, current } = parseAlertDetail(r.detail);
  if (typeof current !== "number") return false;
  if (r.kind === "leave_top10") return current <= 10;
  return r.kind === "position_drop" && typeof before === "number" && current - before < places;
}

/** Message unique des récapitulatifs de la semaine : les chiffres de chaque site, sur une ligne. */
function digestsText(rows: readonly CollectedRow[], appUrl: string): string {
  const figures = rows.map((r) => `${truncate(r.siteName, 40)} (${r.title.split(" : ").slice(1).join(" : ") || "voir le détail"})`).join(" ; ");
  return [`${SEVERITY_ICON.info} Récapitulatif de la semaine pour ${rows.length} sites : ${figures}`, `${trimSlash(appUrl)}/seo`].join("\n");
}

function groupText(rows: readonly CollectedRow[], appUrl: string): string {
  if (rows[0]!.kind === "cannibalisation") return cannibalisationsText(rows, appUrl);
  return rows[0]!.kind === "digest" ? digestsText(rows, appUrl) : keywordText(rows, appUrl);
}

/** Message d'une seule alerte ; une baisse déjà annoncée ne répète pas son annonce. */
function singleText(row: CollectedRow, appUrl: string): string {
  if (!isAggravated(row, "announcedAt")) return alertText(row, appUrl);
  if (row.kind !== "position_drop_batch") return keywordText([row], appUrl);
  return [`${SEVERITY_ICON.critical} ${truncate(row.siteName, 60)} — ${truncate(aggravatedBatchTitle(row.detail), MAX_TITLE)}`, alertsLink(appUrl, row.siteId)].join("\n");
}

/**
 * Début de la fenêtre des alertes de position : l'activation des alertes WhatsApp (null = date inconnue, aucune borne). Retenue parce que
 * la position était revenue, close avant l'envoi puis rouverte, ou créée pendant un arrêt du moteur, une alerte encore ouverte part
 * donc au passage suivant, même des semaines après. Ce qui est né pendant une coupure générale est antérieur à l'activation : il ne
 * part jamais. Couper le seul interrupteur SEO ne change pas cette date, commune à toutes les alertes : les baisses nées entre-temps et
 * encore ouvertes partent au rallumage. Cette date borne aussi les journaux relus : un message ne peut pas être plus ancien que l'alerte qu'il annonce.
 */
const windowStart = (settings: Pick<AlertSettings, "enabledSince">): Date => settings.enabledSince ?? new Date(0);

/** Alertes encore à notifier : la fenêtre du moteur (12 h), et depuis l'activation pour les alertes de position. */
const windowWhere = (since: Date, start: Date) => ({ OR: [{ firstSeenAt: { gte: since } }, { firstSeenAt: { gte: start }, kind: { in: [...LASTING_KINDS] } }] });

/** Alerte de position qui peut attendre le prochain message. */
const isPatient = (r: Pick<CollectedRow, "kind" | "severity">): boolean => PATIENT_KINDS.includes(r.kind as SeoAlertKind) && r.severity !== "critical";

/** Pose `notifiedAt` sur les alertes dont l'envoi est confirmé par le journal du moteur. */
async function syncNotified(since: Date, start: Date): Promise<void> {
  const pending = await prisma.seoAlert.findMany({
    where: { notifiedAt: null, ...windowWhere(since, start) },
    select: { id: true, dedupKey: true },
    // Les ouvertes d'abord (« OPEN » < « RESOLVED » < « SEEN ») : ce sont les seules qui pourraient partir.
    orderBy: [{ status: "asc" }, { firstSeenAt: "desc" }],
    take: MAX_SYNC,
  });
  const logs = await prisma.alertLog.findMany({
    where: {
      status: "SENT",
      OR: [{ dedupKey: { in: pending.map((p) => p.dedupKey) } }, { dedupKey: { startsWith: MORE_PREFIX }, updatedAt: { gte: start } }],
    },
    select: { dedupKey: true, updatedAt: true },
  });
  if (!logs.length) return;

  const sentAt = new Map(logs.map((l) => [l.dedupKey, l.updatedAt]));
  const writes = [];
  for (const p of pending) {
    const at = sentAt.get(p.dedupKey);
    if (at) writes.push(prisma.seoAlert.updateMany({ where: { id: p.id, notifiedAt: null }, data: { notifiedAt: at } }));
  }
  for (const log of logs) {
    const ids = overflowIds(log.dedupKey);
    if (!ids.length) continue;
    writes.push(prisma.seoAlert.updateMany({ where: { id: { in: ids }, notifiedAt: null }, data: { notifiedAt: log.updatedAt } }));
  }
  if (writes.length) await prisma.$transaction(writes);
}

type SiteSwitches = Record<AlertSwitchKey | "enabled", boolean>;

/** Vrai si l'interrupteur du site laisse passer ce type d'alerte. */
function kindAllowed(kind: string, ruleEnabled: boolean | null, sw: SiteSwitches): boolean {
  if (!sw.enabled) return false;
  if (kind === "custom") return ruleEnabled !== false; // règle supprimée (null) : on laisse passer, la règle disparue ne coupe rien
  const key = ALERT_KIND_SWITCH[kind as Exclude<SeoAlertKind, "custom">];
  return key ? sw[key] : false;
}

export async function collectSeoAlerts(settings: AlertSettings, ctx: { now: Date; appUrl: string; since?: Date }): Promise<PendingAlert[]> {
  if (!settings.alertSeo) return [];
  const since = ctx.since ?? new Date(ctx.now.getTime() - DEFAULT_MAX_AGE_MS);

  const start = windowStart(settings);

  await syncNotified(since, start);

  // Alertes que le moteur supprimera : journal FAILED depuis moins de 5 minutes, ou FAILED après 3 essais.
  const failedLogs = await prisma.alertLog.findMany({
    where: {
      status: "FAILED",
      dedupKey: { startsWith: "seo:" },
      updatedAt: { gte: start },
      OR: [{ attempts: { gte: MAX_ATTEMPTS } }, { updatedAt: { gt: new Date(ctx.now.getTime() - RETRY_DELAY_MS) } }],
    },
    select: { dedupKey: true },
    orderBy: { updatedAt: "desc" },
    take: MAX_FAILED_LOGS,
  });
  const suppressed = new Set(failedLogs.map((l) => l.dedupKey));

  const rows = await prisma.seoAlert.findMany({
    where: {
      status: "OPEN",
      notifiedAt: null,
      AND: [windowWhere(since, start)],
      kind: { in: [...ALERT_KINDS] },
      NOT: SILENT_ALERT_WHERE, // hausses du trafic : visibles à l'écran, jamais poussées
      site: { archivedAt: null },
      ...(suppressed.size ? { dedupKey: { notIn: [...suppressed] } } : {}),
    },
    select: {
      id: true,
      siteId: true,
      kind: true,
      dedupKey: true,
      subject: true,
      title: true,
      severity: true,
      detail: true,
      firstSeenAt: true,
      site: { select: { name: true } },
      rule: { select: { enabled: true } },
    },
    orderBy: { firstSeenAt: "desc" }, // d'anciennes alertes retenues ne doivent pas cacher les nouvelles
    take: MAX_READ,
  });

  const siteIds = [...new Set(rows.map((r) => r.siteId))];
  const switchRows = siteIds.length ? await prisma.seoSiteAlertSettings.findMany({ where: { siteId: { in: siteIds } } }) : [];
  const switchesBySite = new Map<string, SiteSwitches>(switchRows.map((s) => [s.siteId, s]));
  const placesBySite = new Map(switchRows.map((s) => [s.siteId, s.positionDropPlaces]));
  const defaults: SiteSwitches = DEFAULT_SITE_ALERT_SETTINGS;

  const all: CollectedRow[] = rows
    .filter((r) => !isBack(r, placesBySite.get(r.siteId) ?? DEFAULT_SITE_ALERT_SETTINGS.positionDropPlaces))
    .filter((r) => kindAllowed(r.kind, r.rule ? r.rule.enabled : null, switchesBySite.get(r.siteId) ?? defaults))
    .map((r) => ({ id: r.id, siteId: r.siteId, siteName: r.site.name, kind: r.kind, dedupKey: r.dedupKey, subject: r.subject, title: r.title, severity: r.severity, detail: r.detail, firstSeenAt: r.firstSeenAt }));

  // À gravité égale, une chute groupée passe d'abord et une cannibalisation (une hypothèse) en dernier : une chute ne doit pas finir
  // dans la ligne « …et N autres » à cause d'elle.
  const order = (r: CollectedRow): number => (r.kind === "position_drop_batch" ? 0 : r.kind === "cannibalisation" ? 2 : 1);
  all.sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1) || order(a) - order(b) || a.firstSeenAt.getTime() - b.firstSeenAt.getTime() || a.dedupKey.localeCompare(b.dedupKey),
  );

  // Rien d'autre à dire : ces alertes attendent le récapitulatif de leur site (s'il est actif).
  const canWait = (r: CollectedRow): boolean =>
    isPatient(r) &&
    (switchesBySite.get(r.siteId) ?? defaults).weeklyDigest &&
    ctx.now.getTime() - r.firstSeenAt.getTime() < PATIENCE_MS;
  const talking = new Set(all.filter((r) => !canWait(r)).map((r) => r.siteId));
  const kept = all.filter((r) => talking.has(r.siteId));

  // Une ligne par mot-clé qui baisse, une pour les cannibalisations d'un site, une pour les récapitulatifs de tous les sites.
  const messages: CollectedRow[][] = [];
  const shared = new Map<string, CollectedRow[]>();
  for (const message of groupByKeyword(kept)) {
    const r = message[0]!;
    const group = r.kind === "cannibalisation" ? r.siteId : r.kind === "digest" ? "digest" : null;
    const same = group ? shared.get(group) : undefined;
    if (same) {
      same.push(r);
      continue;
    }
    messages.push(message);
    if (group) shared.set(group, message);
  }
  const out: PendingAlert[] = messages
    .slice(0, MAX_INDIVIDUAL)
    .map((m) =>
      m.length === 1
        ? { key: m[0]!.dedupKey, kind: "seo", text: singleText(m[0]!, ctx.appUrl) }
        : {
            key: overflowKey(m.map((r) => r.id)),
            kind: "seo",
            text: groupText(m.slice(0, MAX_OVERFLOW_IDS), ctx.appUrl),
          },
    );

  const overflow = messages.slice(MAX_INDIVIDUAL).flat();
  if (overflow.length) {
    const sites = new Set(overflow.map((r) => r.siteId));
    const link = sites.size === 1 ? alertsLink(ctx.appUrl, overflow[0].siteId) : `${trimSlash(ctx.appUrl)}/seo`;
    const n = Math.min(overflow.length, MAX_OVERFLOW_IDS); // la clé ne liste que ces alertes
    out.push({ key: overflowKey(overflow.map((r) => r.id)), kind: "seo", text: `…et ${n} ${n > 1 ? "autres alertes" : "autre alerte"} SEO : ${link}` });
  }

  // Sources annexes : chacune dans son try/catch, une panne n'empêche ni les autres ni les alertes ci-dessus. Leurs clés
  // (seo:task_…, seo:report_…, seo:release:…) sont distinctes de celles des SeoAlert ; le moteur les dédoublonne via AlertLog.
  const sub = { now: ctx.now, appUrl: ctx.appUrl, since: ctx.since };
  try {
    out.push(...(await collectTaskReminders(sub)));
  } catch (err) {
    console.error("[alertes SEO] rappels :", (err as Error).message);
  }
  try {
    out.push(...(await collectReportNotifications(sub)));
  } catch (err) {
    console.error("[alertes SEO] rapports :", (err as Error).message);
  }
  try {
    out.push(...(await collectReleaseCheckupReminders({ ...sub, enabledSince: settings.enabledSince })));
  } catch (err) {
    console.error("[alertes SEO] mises en ligne :", (err as Error).message);
  }

  return out;
}

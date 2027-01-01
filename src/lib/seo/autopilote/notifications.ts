/**
 * Alertes WhatsApp de l'autopilote (événements notables) et résumé hebdomadaire du lundi.
 * `collectAutopilotAlerts` est appelée par le moteur d'alertes (heures calmes, regroupement, dédoublonnage et limite horaire restent les siens).
 *
 *  - une alerte par recommandation qui attend une personne (`listAttention`), clé `seo-autopilot:<reco>:<raison>:<attentionAt>` ;
 *    sauf « page qui bloque la fusion » : un seul message par site et par passage, toutes les PR concernées ensemble ;
 *  - une alerte par événement notable du journal : budget atteint, abonnement non prêt (bascule critique) ;
 *  - le lundi, à l'heure du résumé du matin : un résumé groupé de tous les sites, clé `seo-autopilot-weekly:<semaine ISO>`.
 *
 * Aucun texte libre de la base n'est envoyé tel quel : il est aplati sur une ligne, masqué (secrets) puis tronqué.
 */
import { isDigestDue, isoWeekKey, type PendingAlert } from "@/lib/alerts/rules";
import { prisma } from "@/lib/db";
import { loadProjectsDashboard } from "@/lib/seo/dashboard";
import type { ProjectCard } from "@/lib/seo/dashboard-types";
import { supervisorHrefForSite } from "@/components/seo/superviseur/logic";
import { maskSecrets } from "../superviseur/masque";
import { EMAIL_PATTERN, REMOVED_LINK_TEXT, URL_PATTERN } from "./etat-des-lieux";
import { getRecState, listAttention, type AttentionItem } from "./etat-reco";
import { listEvents } from "./journal";
import { ATTENTION_REASON_LABELS, type AttentionReason, type AutopilotEventType, type WeeklySummary } from "./types";

const DAY_MS = 86_400_000;
const TITLE_MAX = 80;
const SITE_MAX = 40;
const REASON_DETAIL_MAX = 120;
const EVENT_TEXT_MAX = 160;
/** Sites détaillés dans le résumé du lundi ; les suivants tiennent dans « … et N autres ». */
const SUMMARY_MAX_SITES = 8;
/** Longueur maximale du texte du résumé (le moteur coupe à 3500 avec un résumé de tête). */
export const WEEKLY_SUMMARY_MAX_CHARS = 1500;
/** Marqueurs de collecte en attente de DataForSEO : ce n'est pas une dépense. */
const PENDING_SPEND_SERVICE = "serp_pending";

const trimSlash = (url: string) => url.replace(/\/+$/, "");
const supervisorLink = (appUrl: string, siteId: string) => `${trimSlash(appUrl)}${supervisorHrefForSite(siteId)}`;
const journalLink = (appUrl: string) => `${trimSlash(appUrl)}/seo/autopilote`;

/** Aplatit sur une ligne, masque les secrets PUIS borne (une coupe ne laisse jamais un secret à moitié visible). */
export function oneLine(text: string, max: number): string {
  const flat = maskSecrets(text.replace(/\s+/g, " ").trim());
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

const WHATSAPP_FORMAT_CHARS = /[*_~`[\]<>#]/g;

/**
 * Texte libre (titre, motif, nom de site, message) pour WhatsApp : aplati, liens Markdown réduits à leur libellé, adresses et courriels
 * remplacés par « (adresse retirée) », secrets masqués, caractères de mise en forme retirés, puis borné.
 */
export function whatsappText(text: string, max: number): string {
  const raw = typeof text === "string" ? text : String(text ?? "");
  let out = raw.replace(/\s+/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  out = out.replace(URL_PATTERN, REMOVED_LINK_TEXT).replace(EMAIL_PATTERN, REMOVED_LINK_TEXT);
  out = maskSecrets(out).replace(WHATSAPP_FORMAT_CHARS, "").replace(/\s+/g, " ").trim();
  return out.length <= max ? out : `${out.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

// ── Alertes immédiates ───────────────────────────────────────

const URGENT_REASONS: readonly AttentionReason[] = ["ROLLBACK_FAILED"];
const SERIOUS_REASONS: readonly AttentionReason[] = ["DEPLOY_FAILED", "POSTCHECK_FAILED", "ROLLED_BACK"];

function reasonIcon(reason: AttentionReason): string {
  if (URGENT_REASONS.includes(reason)) return "🚨";
  if (SERIOUS_REASONS.includes(reason)) return "🔴";
  return "🟠";
}

export interface AttentionAlertInput {
  item: AttentionItem;
  siteName: string;
  /** Premier motif du refus du vérificateur (VERIFIER_REFUSED). */
  verifierReason: string | null;
  appUrl: string;
}

/** Clé de dédoublonnage : une nouvelle attention (nouvelle date) sur la même recommandation est une nouvelle alerte. */
export const attentionAlertKey = (item: Pick<AttentionItem, "recommendationId" | "reason" | "at">) =>
  `seo-autopilot:${item.recommendationId}:${item.reason}:${item.at.toISOString()}`;

/** Longueur visée pour la première ligne (seule conservée dans un message groupé). */
const HEAD_TARGET = 150;
const TITLE_MIN = 15;

/** Texte d'une alerte d'attention. La première ligne se suffit à elle-même : site, raison et début du titre (le regroupement n'affiche que celle-là). */
export function attentionAlertText(o: AttentionAlertInput): string {
  const { item } = o;
  const urgent = URGENT_REASONS.includes(item.reason);
  const base = `${reasonIcon(item.reason)} ${urgent ? "URGENT — " : ""}${whatsappText(o.siteName, SITE_MAX)} — ${ATTENTION_REASON_LABELS[item.reason]}`;
  const room = Math.min(TITLE_MAX, HEAD_TARGET - base.length - 6);
  const title = whatsappText(item.title, TITLE_MAX);
  const shortTitle = room >= TITLE_MIN && title ? whatsappText(title, room) : "";
  const head = shortTitle ? `${base} — « ${shortTitle} »` : base;
  return [
    head,
    // Titre complet sur sa propre ligne seulement s'il a été raccourci ou omis dans la première.
    title && shortTitle !== title ? `« ${title} »` : null,
    o.verifierReason ? `Motif : ${whatsappText(o.verifierReason, REASON_DETAIL_MAX)}` : null,
    item.prUrl ? `PR : ${oneLine(item.prUrl, 200)}` : null,
    supervisorLink(o.appUrl, item.siteId),
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}

/** Un passage de fusion peut durer : on attend qu'il soit fini pour que son message groupé cite toutes les PR. */
const PUBLICATION_GROUP_DELAY_MS = 10 * 60_000;
const GROUP_MAX_TITLES = 5;

/** Un message par site et par passage (toutes les attentes posées par un même passage portent sa date). */
function publicationBlockedAlerts(items: readonly AttentionItem[], names: ReadonlyMap<string, string>, now: Date, appUrl: string): PendingAlert[] {
  const groups = new Map<string, AttentionItem[]>();
  for (const item of items) {
    if (now.getTime() - item.at.getTime() < PUBLICATION_GROUP_DELAY_MS) continue;
    const key = `seo-autopilot:${item.siteId}:PUBLICATION_BLOCKED:${item.at.toISOString()}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups].map(([key, group]) => {
    const siteName = names.get(group[0].siteId) ?? "Site";
    if (group.length === 1) return { key, kind: "seo-autopilot", text: attentionAlertText({ item: group[0], siteName, verifierReason: null, appUrl }) };
    const hidden = group.length - GROUP_MAX_TITLES;
    const text = [
      `${reasonIcon("PUBLICATION_BLOCKED")} ${whatsappText(siteName, SITE_MAX)} — ${group.length} PR bloquées depuis 3 jours par leur page ou leur site d'essai : à regarder`,
      ...group.slice(0, GROUP_MAX_TITLES).map((i) => `• « ${whatsappText(i.title, TITLE_MAX)} »`),
      ...(hidden > 0 ? [`… et ${hidden} ${plural(hidden, "autre", "autres")}`] : []),
      supervisorLink(appUrl, group[0].siteId),
    ].join("\n");
    return { key, kind: "seo-autopilot", text };
  });
}

async function attentionAlerts(since: Date, now: Date, appUrl: string): Promise<PendingAlert[]> {
  const items = await listAttention({ since });
  if (!items.length) return [];
  const siteIds = [...new Set(items.map((i) => i.siteId))];
  const sites = await prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } });
  const names = new Map(sites.map((s) => [s.id, s.name]));
  const out = publicationBlockedAlerts(items.filter((i) => i.reason === "PUBLICATION_BLOCKED"), names, now, appUrl);
  for (const item of items) {
    if (item.reason === "PUBLICATION_BLOCKED") continue;
    let verifierReason: string | null = null;
    if (item.reason === "VERIFIER_REFUSED") {
      const state = await getRecState(item.recommendationId).catch(() => null);
      verifierReason = state?.verifyReasons?.find((r) => r.message.trim())?.message ?? null;
    }
    out.push({
      key: attentionAlertKey(item),
      kind: "seo-autopilot",
      text: attentionAlertText({ item, siteName: names.get(item.siteId) ?? "Site", verifierReason, appUrl }),
    });
  }
  return out;
}

/**
 * Clé de dédoublonnage d'un événement notable. Budget atteint : une alerte par mois (UTC) et par portée (un site, ou « global »),
 * quel que soit le nombre d'événements. Changement de mode critique : une alerte par événement.
 */
export function eventAlertKey(e: { id: string; type: string; siteId: string | null; rule: string | null; createdAt: Date }): string {
  if (e.type !== "BUDGET_REACHED") return `seo-autopilot:event:${e.id}`;
  const scope = e.rule === "CAP_GLOBAL_BUDGET" ? "global" : (e.siteId ?? "global");
  return `seo-autopilot:budget:${e.createdAt.toISOString().slice(0, 7)}:${scope}`;
}

const NOTABLE_EVENTS: AutopilotEventType[] = ["BUDGET_REACHED", "AUTH_MODE_SWITCHED"];

async function eventAlerts(since: Date, appUrl: string): Promise<PendingAlert[]> {
  const { items } = await listEvents({ types: NOTABLE_EVENTS, from: since, limit: 200 });
  // Un changement de mode qui n'est pas critique est une information du journal, pas une alerte.
  const wanted = items.filter((e) => e.type === "BUDGET_REACHED" || (e.type === "AUTH_MODE_SWITCHED" && e.severity === "CRITICAL"));
  if (!wanted.length) return [];
  const siteIds = [...new Set(wanted.map((e) => e.siteId).filter((s): s is string => !!s))];
  const sites = siteIds.length ? await prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(sites.map((s) => [s.id, s.name]));
  const seen = new Set<string>();
  const alerts: PendingAlert[] = [];
  for (const e of wanted) {
    const key = eventAlertKey(e);
    // Un seul message par mois et par portée pour le budget (le journal peut en contenir plusieurs).
    if (seen.has(key)) continue;
    seen.add(key);
    const site = e.siteId ? names.get(e.siteId) : undefined;
    const head = e.type === "BUDGET_REACHED" ? "💸 Autopilote SEO — budget atteint" : "🔑 Autopilote SEO — abonnement Claude non prêt";
    alerts.push({
      key,
      kind: "seo-autopilot",
      text: [head + (site ? ` (${whatsappText(site, SITE_MAX)})` : ""), whatsappText(e.message, EVENT_TEXT_MAX), journalLink(appUrl)].join("\n"),
    });
  }
  return alerts;
}

// ── Résumé du lundi ──────────────────────────────────────────

export interface WeeklySiteDetail {
  siteId: string;
  name: string;
  detected: number;
  approved: number;
  openPrs: number;
  merged: number;
  live: number;
  rolledBack: number;
  waitingForYou: number;
  manualActions: number;
}

/** Résumé du lundi enrichi : PR ouvertes, dépense IA ventilée par mode d'authentification et détail par site. */
export interface WeeklySummaryDetails extends WeeklySummary {
  sites: WeeklySiteMetrics[];
  openPrs: number;
  aiSpendApiUsd: number;
  aiSpendSubscriptionUsd: number;
  /** Part de la dépense IA due aux runs de l'autopilote (voir isAutopilotRun), ventilée API / abonnement. */
  aiSpendAutopilotUsd: number;
  aiSpendAutopilotApiUsd: number;
  aiSpendAutopilotSubscriptionUsd: number;
  perSite: WeeklySiteDetail[];
}

/** Pull request ouverte et pas encore fusionnée (de la PR ouverte à la vérification). */
const OPEN_PR_STATUSES = ["PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];
const FINISHED_STATUSES = ["DONE", "DISMISSED", "RESOLVED"];

const round2 = (n: number) => Math.round(n * 100) / 100;
const bump = (m: Map<string, number>, key: string | null | undefined) => {
  if (key) m.set(key, (m.get(key) ?? 0) + 1);
};

/** Chiffres d'un site dans le résumé, plus la fin réelle de sa période de clics quand elle a reculé (retard de Google). */
export type WeeklySiteMetrics = WeeklySummary["sites"][number] & {
  /** `traffic.endDate` de la carte (AAAA-MM-JJ) quand il précède la fin théorique ; absent sinon (texte du résumé inchangé). */
  clicksUntil?: string;
};

/** `nominalEnd` : fin théorique (`trafficRange.to`), sert seulement à savoir si la période de la carte a reculé. */
function cardMetrics(card: ProjectCard | undefined, nominalEnd: string | null): Omit<WeeklySiteMetrics, "siteId" | "name"> {
  const health = card?.health.state === "OK" ? card.health : null;
  const traffic = card?.traffic.state === "OK" ? card.traffic : null;
  const visibility = card?.visibility.state === "OK" ? card.visibility : null;
  const clicksDeltaPct = traffic?.change != null ? Math.round(traffic.change * 1000) / 10 : null;
  const end = traffic?.endDate;
  return {
    healthScore: health?.score ?? null,
    healthDelta: health?.change ?? null,
    clicksDeltaPct,
    visibilityDelta: visibility?.change ?? null,
    ...(clicksDeltaPct !== null && end && nominalEnd && end < nominalEnd ? { clicksUntil: end } : {}),
  };
}

/**
 * Critère « run de l'autopilote » : ClaudeRun.auto = true (lancé par le pilote automatique, et non par un clic)
 * OU kind = PR_REVIEW (vérification indépendante d'une PR, toujours déclenchée par l'autopilote).
 * Choix volontairement simple : un seul champ du run, sans jointure sur les recommandations.
 */
export function isAutopilotRun(r: { auto: boolean; kind: string }): boolean {
  return r.auto === true || r.kind === "PR_REVIEW";
}

export async function buildWeeklySummary(now: Date): Promise<WeeklySummaryDetails> {
  const from = new Date(now.getTime() - 7 * DAY_MS);
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const inScope = { siteId: { in: sites.map((s) => s.id) } };

  const [created, events, openPrRows, doneRows, manualRows, withState, attention, runs, dfs] = await Promise.all([
    prisma.seoRecommendation.findMany({ where: { ...inScope, createdAt: { gte: from, lte: now } }, select: { siteId: true } }),
    prisma.autopilotEvent.findMany({
      where: { ...inScope, createdAt: { gte: from, lte: now }, type: { in: ["AUTO_APPROVED", "MERGED", "ROLLBACK_DONE"] } },
      select: { siteId: true, type: true },
    }),
    prisma.seoRecommendation.findMany({ where: { ...inScope, status: { in: OPEN_PR_STATUSES } }, select: { siteId: true } }),
    prisma.autopilotRecState.findMany({
      where: {
        mergedBy: "AUTOPILOT",
        recommendation: { ...inScope, status: "DONE" },
        OR: [{ mergedAt: { gte: from } }, { deployFinishedAt: { gte: from } }, { postDeployAt: { gte: from } }],
      },
      select: { mergedAt: true, deployFinishedAt: true, postDeployAt: true, recommendation: { select: { siteId: true } } },
    }),
    prisma.seoRecommendation.findMany({ where: { ...inScope, kind: "EXTERNAL_MANUAL", status: { notIn: FINISHED_STATUSES } }, select: { siteId: true } }),
    prisma.seoRecommendation.findMany({ where: { ...inScope, autopilotState: { isNot: null } }, select: { siteId: true } }),
    listAttention(),
    prisma.claudeRun.findMany({ where: { createdAt: { gte: from, lte: now }, costUsd: { not: null } }, select: { costUsd: true, authMode: true, auto: true, kind: true } }),
    prisma.dataForSeoSpend.aggregate({ where: { createdAt: { gte: from, lte: now }, service: { not: PENDING_SPEND_SERVICE } }, _sum: { costUsd: true } }),
  ]);

  const detected = new Map<string, number>();
  const approved = new Map<string, number>();
  const merged = new Map<string, number>();
  const rolledBack = new Map<string, number>();
  const openPrs = new Map<string, number>();
  const live = new Map<string, number>();
  const waiting = new Map<string, number>();
  const manual = new Map<string, number>();
  const withAutopilotState = new Set(withState.map((r) => r.siteId));

  for (const r of created) bump(detected, r.siteId);
  for (const e of events) bump(e.type === "AUTO_APPROVED" ? approved : e.type === "MERGED" ? merged : rolledBack, e.siteId);
  for (const r of openPrRows) bump(openPrs, r.siteId);
  for (const r of doneRows) {
    const at = r.postDeployAt ?? r.deployFinishedAt ?? r.mergedAt;
    if (at && at >= from && at <= now) bump(live, r.recommendation.siteId);
  }
  for (const a of attention) bump(waiting, a.siteId);
  for (const r of manualRows) bump(manual, r.siteId);

  let cards = new Map<string, ProjectCard>();
  let nominalEnd: string | null = null;
  try {
    // Période de clics finie au dernier jour livré par Google (retard normal) : variation sur 28 jours complets.
    const dash = await loadProjectsDashboard({ now, alignTrafficToDataEnd: true });
    nominalEnd = dash.trafficRange.to;
    cards = new Map(dash.groups.flatMap((g) => g.cards).map((c) => [c.id, c]));
  } catch (err) {
    // Des chiffres de santé illisibles ne doivent pas empêcher le résumé : les évolutions restent inconnues.
    console.error("[autopilote] résumé : tableau de bord", (err as Error).message);
  }

  const perSite: WeeklySiteDetail[] = [];
  const siteRows: WeeklySiteMetrics[] = [];
  for (const s of sites) {
    const d: WeeklySiteDetail = {
      siteId: s.id,
      name: s.name,
      detected: detected.get(s.id) ?? 0,
      approved: approved.get(s.id) ?? 0,
      openPrs: openPrs.get(s.id) ?? 0,
      merged: merged.get(s.id) ?? 0,
      live: live.get(s.id) ?? 0,
      rolledBack: rolledBack.get(s.id) ?? 0,
      waitingForYou: waiting.get(s.id) ?? 0,
      manualActions: manual.get(s.id) ?? 0,
    };
    const active = d.detected + d.approved + d.openPrs + d.merged + d.live + d.rolledBack + d.waitingForYou + d.manualActions > 0;
    if (!active && !withAutopilotState.has(s.id)) continue;
    perSite.push(d);
    siteRows.push({ siteId: s.id, name: s.name, ...cardMetrics(cards.get(s.id), nominalEnd) });
  }

  const sum = (pick: (d: WeeklySiteDetail) => number) => perSite.reduce((t, d) => t + pick(d), 0);
  let api = 0;
  let subscription = 0;
  let autoApi = 0;
  let autoSubscription = 0;
  for (const r of runs) {
    // Un run sans mode précisé compte en API.
    const cost = r.costUsd ?? 0;
    const sub = r.authMode === "SUBSCRIPTION";
    if (sub) subscription += cost;
    else api += cost;
    if (isAutopilotRun(r)) {
      if (sub) autoSubscription += cost;
      else autoApi += cost;
    }
  }

  return {
    weekKey: isoWeekKey(now),
    from: from.toISOString(),
    to: now.toISOString(),
    detected: sum((d) => d.detected),
    approved: sum((d) => d.approved),
    merged: sum((d) => d.merged),
    live: sum((d) => d.live),
    rolledBack: sum((d) => d.rolledBack),
    waitingForYou: sum((d) => d.waitingForYou),
    manualActions: sum((d) => d.manualActions),
    sites: siteRows,
    aiSpendUsd: round2(api + subscription),
    dataForSeoSpendUsd: round2(dfs._sum.costUsd ?? 0),
    openPrs: sum((d) => d.openPrs),
    aiSpendApiUsd: round2(api),
    aiSpendSubscriptionUsd: round2(subscription),
    aiSpendAutopilotUsd: round2(autoApi + autoSubscription),
    aiSpendAutopilotApiUsd: round2(autoApi),
    aiSpendAutopilotSubscriptionUsd: round2(autoSubscription),
    perSite,
  };
}

const num = (n: number, digits = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: digits });
const signed = (n: number, digits = 1) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n), digits)}`;
const usd = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const dayMonth = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

/** « 17/10 » à partir d'un jour AAAA-MM-JJ (sans passer par le fuseau de la machine). */
const isoDayMonth = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : null);

function clicksPart(m: WeeklySiteMetrics): string {
  const until = m.clicksUntil ? isoDayMonth(m.clicksUntil) : null;
  return `clics ${signed(m.clicksDeltaPct ?? 0)} %${until ? ` (données jusqu'au ${until})` : ""}`;
}

function siteLine(d: WeeklySiteDetail, m: WeeklySiteMetrics | undefined): string {
  const parts = [
    d.detected ? `${d.detected} ${plural(d.detected, "détectée", "détectées")}` : null,
    d.approved ? `${d.approved} ${plural(d.approved, "approuvée", "approuvées")}` : null,
    d.live ? `${d.live} en ligne` : null,
    d.rolledBack ? `${d.rolledBack} ${plural(d.rolledBack, "annulée", "annulées")}` : null,
    d.waitingForYou ? `${d.waitingForYou} à valider` : null,
    m?.healthScore != null ? `santé ${num(m.healthScore, 0)}${m.healthDelta != null ? ` (${signed(m.healthDelta)})` : ""}` : null,
    m?.clicksDeltaPct != null ? clicksPart(m) : null,
    m?.visibilityDelta != null ? `positions ${signed(m.visibilityDelta)} pt` : null,
  ].filter((x): x is string => x !== null);
  return `• ${oneLine(d.name, SITE_MAX)}${parts.length ? ` : ${parts.join(", ")}` : ""}`;
}

/** Texte WhatsApp du résumé du lundi (1500 caractères au plus) : totaux, puis une ligne par site (8 au plus, puis « … et N autres »). */
export function renderWeeklySummary(summary: WeeklySummaryDetails, appUrl: string): string {
  const head = [
    `🤖 Autopilote SEO — semaine du ${dayMonth(summary.from)} au ${dayMonth(summary.to)}`,
    `Détectées ${summary.detected} · approuvées ${summary.approved} · PR ouvertes ${summary.openPrs}`,
    `Fusionnées ${summary.merged} (en ligne ${summary.live}) · retours arrière ${summary.rolledBack}`,
    `Pour vous : ${summary.waitingForYou} à valider · ${summary.manualActions} ${plural(summary.manualActions, "action manuelle", "actions manuelles")}`,
    `Dépense IA de la semaine : ${usd(summary.aiSpendUsd)} au total, dont autopilote ${usd(summary.aiSpendAutopilotUsd)} (API ${usd(summary.aiSpendAutopilotApiUsd)} · abonnement ${usd(summary.aiSpendAutopilotSubscriptionUsd)} à la valeur API)`,
    `Dépenses : IA via API ${usd(summary.aiSpendApiUsd)} · abonnement ${usd(summary.aiSpendSubscriptionUsd)} · DataForSEO ${usd(summary.dataForSeoSpendUsd)}`,
  ];
  const metrics = new Map(summary.sites.map((s) => [s.siteId, s]));
  const tail = ["", `Journal et validations : ${journalLink(appUrl)}`];
  const compose = (shownCount: number): string => {
    const hidden = summary.perSite.length - shownCount;
    const lines = summary.perSite.slice(0, shownCount).map((d) => siteLine(d, metrics.get(d.siteId)));
    if (hidden > 0) lines.push(`… et ${hidden} ${plural(hidden, "autre", "autres")}`);
    return [...head, ...(lines.length ? ["", "Par site :", ...lines] : []), ...tail].join("\n");
  };
  // Si le texte dépasse la limite, on montre moins de sites plutôt que de couper le lien final.
  for (let n = Math.min(SUMMARY_MAX_SITES, summary.perSite.length); n >= 0; n--) {
    const text = compose(n);
    if (text.length <= WEEKLY_SUMMARY_MAX_CHARS) return text;
  }
  return compose(0).slice(0, WEEKLY_SUMMARY_MAX_CHARS - 1) + "…";
}

export async function collectAutopilotAlerts(
  settings: { alertAutopilot: boolean; autopilotWeekly: boolean; digestTime?: string; enabledSince?: Date | null },
  ctx: { now: Date; since: Date; appUrl: string },
): Promise<PendingAlert[]> {
  const out: PendingAlert[] = [];
  if (settings.alertAutopilot) {
    out.push(...(await attentionAlerts(ctx.since, ctx.now, ctx.appUrl)));
    out.push(...(await eventAlerts(ctx.since, ctx.appUrl)));
  }
  // Le lundi, à l'heure du résumé du matin ; une seule fois par semaine ISO (la clé le garantit).
  if (settings.autopilotWeekly && ctx.now.getDay() === 1 && isDigestDue(ctx.now, settings.digestTime ?? "08:00", settings.enabledSince ?? null)) {
    // Déjà envoyé cette semaine ? On ne construit rien (la construction est coûteuse).
    const weeklyKey = `seo-autopilot-weekly:${isoWeekKey(ctx.now)}`;
    const sent = await prisma.alertLog.findUnique({ where: { dedupKey: weeklyKey }, select: { status: true } }).catch(() => null);
    if (sent?.status === "SENT") return out;
    const summary = await buildWeeklySummary(ctx.now);
    if (summary.perSite.length) {
      out.push({ key: weeklyKey, kind: "seo-autopilot-weekly", text: renderWeeklySummary(summary, ctx.appUrl) });
    }
  }
  return out;
}

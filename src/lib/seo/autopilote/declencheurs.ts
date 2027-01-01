/**
 * Déclenchement sur événement : détection des événements d'un site (relevé de positions complet, audit terminé, changement Search Console
 * significatif, alerte critique, rapport d'agent) et passage du superviseur limité au site concerné. Voir « Déclenchement sur événement »
 * dans docs/ARCHITECTURE.md.
 *
 * `detectSiteEvents` ne fait que LIRE la base : il rend les événements nouveaux et les curseurs tels qu'ils doivent être une fois ces
 * événements pris en compte. `runEventTriggers` les enregistre (table `AutopilotSiteState`) seulement après un passage réussi, de sorte
 * qu'un passage en échec est retenté au cycle suivant. Le passage horaire reste le filet de sécurité de tout ce qui n'a pas pu être traité.
 */
import { CONFIRM_WAIT_MS, READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { PENDING_MAX_AGE_MS, PENDING_SERVICE } from "@/lib/seo/rank-collect";
import { parseRankTag } from "@/lib/seo/rank-collect-logic";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { maskSecrets } from "../superviseur/masque";
import { runSupervisorPass, type PassResult } from "../superviseur/passage";
import { isAutopilotCycleEnabled } from "./config";
import { recordEvent } from "./journal";
import { listEffectivePolicies } from "./politique";
import {
  GSC_SIGNIFICANCE,
  SITE_EVENT_TYPES,
  type DetectedSiteEvent,
  type EffectiveAutopilotPolicy,
  type GscWindow,
  type SiteEventCursors,
  type SiteEventType,
  type StepContext,
  type StepOutcome,
} from "./types";

/** Délai de calme exigé après le dernier relevé d'une semaine avant de la considérer comme complète (minutes). */
export const RANK_SETTLE_MINUTES = 10;

const DAY_MS = 86_400_000;

const emptyCursors = (): SiteEventCursors => ({
  lastRankWeek: null,
  lastAuditId: null,
  lastGscDate: null,
  lastAgentRunId: null,
  lastCriticalAlertAt: null,
});

function cursorsOf(state: Partial<SiteEventCursors> | null): SiteEventCursors {
  return {
    lastRankWeek: state?.lastRankWeek ?? null,
    lastAuditId: state?.lastAuditId ?? null,
    lastGscDate: state?.lastGscDate ?? null,
    lastAgentRunId: state?.lastAgentRunId ?? null,
    lastCriticalAlertAt: state?.lastCriticalAlertAt ?? null,
  };
}

function sameCursors(a: SiteEventCursors, b: SiteEventCursors): boolean {
  return (
    a.lastRankWeek === b.lastRankWeek &&
    a.lastAuditId === b.lastAuditId &&
    a.lastGscDate === b.lastGscDate &&
    a.lastAgentRunId === b.lastAgentRunId &&
    (a.lastCriticalAlertAt?.getTime() ?? null) === (b.lastCriticalAlertAt?.getTime() ?? null)
  );
}

// ── Changement Search Console significatif ───────────────────

/** Variation relative en valeur absolue ; la période précédente doit être non nulle. */
const relativeChange = (current: number, previous: number): number => Math.abs(current - previous) / previous;

/** Impressions minimales de CHAQUE fenêtre de 7 jours pour qu'une variation de position moyenne compte (en dessous, la position est trop bruitée). */
export const GSC_POSITION_MIN_IMPRESSIONS = 50;
/** Un même changement Search Console ne redéclenche pas un passage avant ce délai (jours), sauf aggravation. */
export const GSC_EVENT_REPEAT_DAYS = 7;
/** Aggravation : l'ampleur du changement atteint au moins ce multiple de celle du dernier événement Search Console. */
export const GSC_AGGRAVATION_FACTOR = 1.5;

type GscThresholds = Readonly<Record<keyof typeof GSC_SIGNIFICANCE, number>>;

/**
 * Ampleur du changement Search Console : 0 s'il n'est pas significatif, sinon le plus grand rapport « variation / seuil » (au moins 1)
 * parmi les clics, les impressions et la position moyenne. Seuils inclusifs.
 */
export function gscChangeMagnitude(current: GscWindow, previous: GscWindow, thresholds: GscThresholds = GSC_SIGNIFICANCE): number {
  let magnitude = 0;
  if (previous.clicks > 0 && previous.clicks >= thresholds.minPreviousClicks) {
    const change = relativeChange(current.clicks, previous.clicks);
    if (change >= thresholds.clicksDeltaRatio) magnitude = Math.max(magnitude, change / thresholds.clicksDeltaRatio);
  }
  if (previous.impressions > 0 && previous.impressions >= thresholds.minPreviousImpressions) {
    const change = relativeChange(current.impressions, previous.impressions);
    if (change >= thresholds.impressionsDeltaRatio) magnitude = Math.max(magnitude, change / thresholds.impressionsDeltaRatio);
  }
  if (
    current.position !== null &&
    previous.position !== null &&
    current.impressions >= GSC_POSITION_MIN_IMPRESSIONS &&
    previous.impressions >= GSC_POSITION_MIN_IMPRESSIONS
  ) {
    const change = Math.abs(current.position - previous.position);
    if (change >= thresholds.positionDelta) magnitude = Math.max(magnitude, change / thresholds.positionDelta);
  }
  return magnitude;
}

/**
 * Vrai si l'une des trois variations (clics, impressions, position moyenne) atteint son seuil ; seuils inclusifs. La position ne compte
 * que si chacune des deux fenêtres a au moins `GSC_POSITION_MIN_IMPRESSIONS` impressions.
 */
export function isGscChangeSignificant(current: GscWindow, previous: GscWindow, thresholds: GscThresholds = GSC_SIGNIFICANCE): boolean {
  return gscChangeMagnitude(current, previous, thresholds) > 0;
}

/** Événement détecté, avec des précisions que le journal conserve (ampleur du changement Search Console). */
export type DetectedSiteEventWithDetail = DetectedSiteEvent & { detail?: Record<string, unknown> };

function readMagnitude(detail: string | null): number | null {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    const m = typeof parsed === "object" && parsed !== null ? (parsed as { magnitude?: unknown }).magnitude : undefined;
    return typeof m === "number" && Number.isFinite(m) ? m : null;
  } catch {
    return null;
  }
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function windowOf(rows: { clicks: number; impressions: number; position: number }[]): GscWindow {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return { clicks, impressions, position: impressions > 0 ? weighted / impressions : null };
}

// ── Détection ────────────────────────────────────────────────

type SiteLite = { id: string; umamiWebsiteId: string | null };

/** Dernière semaine de relevé du site, si elle est postérieure au curseur ET complète ; sinon null (on la reverra au cycle suivant). */
async function detectRankWeek(site: SiteLite, last: string | null, now: Date): Promise<string | null> {
  const latest = await prisma.seoRankCheck.findFirst({ where: { siteId: site.id, ...READABLE_CHECK }, orderBy: { weekStart: "desc" }, select: { weekStart: true } });
  if (!latest || (last !== null && latest.weekStart <= last)) return null;
  const week = latest.weekStart;

  const newest = await prisma.seoRankCheck.aggregate({ where: { siteId: site.id, weekStart: week, ...READABLE_CHECK }, _max: { checkedAt: true } });
  const checkedAt = newest._max.checkedAt;
  if (!checkedAt || now.getTime() - checkedAt.getTime() < RANK_SETTLE_MINUTES * 60_000) return null;

  const keywords = await prisma.seoKeyword.findMany({
    where: { OR: [{ seoSiteId: site.id }, { siteId: keywordSiteKey(site) }] },
    select: { id: true },
  });
  const ids = new Set(keywords.map((k) => k.id));
  const markers = await prisma.dataForSeoSpend.findMany({
    where: { service: PENDING_SERVICE, createdAt: { gt: new Date(now.getTime() - PENDING_MAX_AGE_MS) }, taskId: { contains: `:${week}` } },
    select: { taskId: true },
  });
  const pending = markers.some((m) => {
    const key = parseRankTag(m.taskId);
    return key !== null && key.weekStart === week && ids.has(key.keywordId);
  });
  if (pending) return null;
  // Vérification automatique pas encore envoyée (aucun marqueur) : on l'attend au plus 24 h.
  const awaiting = await prisma.seoRankCheck.count({
    where: { siteId: site.id, weekStart: week, confirmStatus: "PENDING", checkedAt: { gt: new Date(now.getTime() - CONFIRM_WAIT_MS) } },
  });
  return awaiting > 0 ? null : week;
}

/**
 * Événements nouveaux d'un site et curseurs à enregistrer une fois ces événements pris en compte. Lecture seule. `siteId` = `Site.id`.
 * Sans ligne d'état, tout l'existant compte comme nouveau (un seul passage les réunit). Site inconnu : aucun événement.
 */
export async function detectSiteEvents(siteId: string, now: Date = new Date()): Promise<{ events: DetectedSiteEvent[]; cursors: SiteEventCursors }> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true } });
  if (!site) return { events: [], cursors: emptyCursors() };
  const current = cursorsOf(await prisma.autopilotSiteState.findUnique({ where: { siteId } }));
  const cursors: SiteEventCursors = { ...current };
  const found = new Map<SiteEventType, DetectedSiteEventWithDetail>();
  const add = (type: SiteEventType, ref: string, message: string) => found.set(type, { siteId, type, ref, message });

  // Relevé de positions
  const week = await detectRankWeek(site, current.lastRankWeek, now);
  if (week !== null) {
    add("RANK_WEEK", week, `Nouveau relevé de positions complet (semaine du ${week}).`);
    cursors.lastRankWeek = week;
  }

  // Audit technique terminé
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS" },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (audit && audit.id !== current.lastAuditId) {
    add("AUDIT_DONE", audit.id, "Un audit technique vient de se terminer.");
    cursors.lastAuditId = audit.id;
  }

  // Search Console : le jour le plus récent fait toujours avancer le curseur, l'événement n'existe que si le changement est significatif
  const lastDay = await prisma.gscDay.findFirst({ where: { siteId, device: "ALL" }, orderBy: { date: "desc" }, select: { date: true } });
  if (lastDay && (current.lastGscDate === null || lastDay.date > current.lastGscDate)) {
    const end = Date.parse(`${lastDay.date}T00:00:00Z`);
    const rows = await prisma.gscDay.findMany({
      where: { siteId, device: "ALL", date: { gte: isoDay(end - 13 * DAY_MS), lte: lastDay.date } },
      select: { date: true, clicks: true, impressions: true, position: true },
    });
    const split = isoDay(end - 6 * DAY_MS);
    const recent = windowOf(rows.filter((r) => r.date >= split));
    const before = windowOf(rows.filter((r) => r.date < split));
    const magnitude = gscChangeMagnitude(recent, before);
    if (magnitude > 0) {
      // Un même changement reste visible plusieurs jours de suite : au plus un événement par fenêtre de 7 jours, sauf aggravation.
      const previousEvent = await prisma.autopilotEvent.findFirst({
        where: { siteId, type: "EVENT_DETECTED", detail: { contains: '"type":"GSC_SIGNIFICANT"' }, createdAt: { gte: new Date(now.getTime() - GSC_EVENT_REPEAT_DAYS * DAY_MS) } },
        orderBy: { createdAt: "desc" },
        select: { detail: true },
      });
      const previousMagnitude = previousEvent ? readMagnitude(previousEvent.detail) : null;
      const worsened = previousMagnitude !== null && magnitude >= previousMagnitude * GSC_AGGRAVATION_FACTOR;
      if (!previousEvent || worsened) {
        found.set("GSC_SIGNIFICANT", {
          siteId,
          type: "GSC_SIGNIFICANT",
          ref: lastDay.date,
          message: `Changement notable dans Search Console (7 jours se terminant le ${lastDay.date}).`,
          detail: { magnitude: Math.round(magnitude * 100) / 100 },
        } satisfies DetectedSiteEventWithDetail);
      }
    }
    cursors.lastGscDate = lastDay.date;
  }

  // Alertes critiques
  const alerts = await prisma.seoAlert.findMany({
    where: {
      siteId,
      severity: "critical",
      status: { in: ["OPEN", "SEEN"] },
      ...(current.lastCriticalAlertAt ? { firstSeenAt: { gt: current.lastCriticalAlertAt } } : {}),
    },
    orderBy: [{ firstSeenAt: "desc" }, { id: "desc" }],
    select: { id: true, title: true, firstSeenAt: true },
  });
  const newest = alerts[0];
  if (newest) {
    const many = alerts.length > 1;
    add("CRITICAL_ALERT", newest.id, `${alerts.length} alerte${many ? "s" : ""} critique${many ? "s" : ""} ouverte${many ? "s" : ""}, la plus récente : « ${newest.title} ».`);
    cursors.lastCriticalAlertAt = newest.firstSeenAt;
  }

  // Rapport de l'Agent SEO
  const run = await prisma.claudeRun.findFirst({
    where: { kind: "SEO_AUDIT", status: "SUCCESS", report: { not: null }, siteId: keywordSiteKey(site) },
    orderBy: [{ finishedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (run && run.id !== current.lastAgentRunId) {
    add("AGENT_REPORT", run.id, "Une analyse de l'Agent SEO vient de se terminer.");
    cursors.lastAgentRunId = run.id;
  }

  return { events: SITE_EVENT_TYPES.flatMap((t) => found.get(t) ?? []), cursors };
}

// ── Étape du cycle ───────────────────────────────────────────

/** Dépendances injectables (tests : aucun passage réel, aucune IA, aucun réseau). */
export interface EventTriggerDeps {
  isEnabled?: () => boolean;
  listPolicies?: () => Promise<EffectiveAutopilotPolicy[]>;
  runPass?: (opts: { siteIds: string[]; now: Date }) => Promise<PassResult>;
  record?: typeof recordEvent;
}

/** Enregistre les curseurs (et, si donné, la date du passage). Ne touche à aucun autre champ de la ligne (`lastWeeklyReportWeek` reste intact). */
async function saveCursors(siteId: string, cursors: SiteEventCursors, passAt?: Date): Promise<void> {
  const data = { ...cursors, ...(passAt ? { lastEventPassAt: passAt } : {}) };
  await prisma.autopilotSiteState.upsert({ where: { siteId }, create: { siteId, ...data }, update: data });
}

/** Message du passage qui signale le plafond de nouvelles recommandations par site (voir `processSite` dans passage.ts) : seule erreur tolérée. */
const isCapNotice = (m: string): boolean => /plafond de \d+ nouvelles recommandations atteint/.test(m);

const messageOf = (e: unknown): string => maskSecrets(e instanceof Error ? e.message : String(e));

/**
 * Étape « événements » du cycle : pour chaque site actif, détecte les événements nouveaux et lance UN passage du superviseur limité au
 * site. Les curseurs n'avancent qu'après un passage réussi. Ne lève jamais : l'erreur d'un site va dans `errors`.
 */
export async function runEventTriggers(ctx: StepContext, deps: EventTriggerDeps = {}): Promise<StepOutcome> {
  const isEnabled = deps.isEnabled ?? (() => isAutopilotCycleEnabled());
  const out: StepOutcome = { processed: 0, notes: [], errors: [] };
  try {
    if (!isEnabled()) return { ...out, skipped: "KILL_SWITCH" };
    const listPolicies = deps.listPolicies ?? listEffectivePolicies;
    const runPass = deps.runPass ?? ((o: { siteIds: string[]; now: Date }) => runSupervisorPass({ trigger: "EVENT", siteIds: o.siteIds, now: o.now }));
    const record = deps.record ?? recordEvent;
    for (const policy of await listPolicies()) {
      if (!policy.active) continue;
      const siteId = policy.siteId;
      try {
        const { events, cursors } = await detectSiteEvents(siteId, ctx.now);
        const state = await prisma.autopilotSiteState.findUnique({ where: { siteId } });
        if (events.length === 0) {
          // Un jour Search Console non significatif est « pris en compte » sans événement.
          if (!sameCursors(cursorsOf(state), cursors)) await saveCursors(siteId, cursors);
          continue;
        }
        // Délai minimal entre deux passages sur événement : rien n'est enregistré, ces événements seront revus au cycle suivant.
        if (state?.lastEventPassAt && ctx.now.getTime() - state.lastEventPassAt.getTime() < policy.eventMinIntervalMinutes * 60_000) continue;

        let result: PassResult;
        try {
          result = await runPass({ siteIds: [siteId], now: ctx.now });
        } catch (e) {
          out.errors.push(`Passage sur événement impossible pour le site ${siteId} : ${messageOf(e)}`);
          continue;
        }
        // Les erreurs du passage sont toutes remontées. Les curseurs n'avancent pas s'il n'y a pas d'identifiant, si le passage a été interrompu
        // ou si un collecteur a échoué (une source non relue a pu manquer l'événement) ; seul le plafond de nouvelles recommandations par
        // passage est toléré, car il n'efface rien : les recommandations restantes sont reprises au passage suivant.
        for (const m of result.errors) out.errors.push(`Site ${siteId} : ${maskSecrets(m)}`);
        if (result.passId === null) {
          out.notes.push(`Un passage est déjà en cours : les événements du site ${siteId} seront repris au prochain cycle.`);
          continue;
        }
        if (result.errors.some((m) => !isCapNotice(m))) continue;

        await saveCursors(siteId, cursors, ctx.now);
        const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true } });
        for (const ev of events) {
          await record({ type: "EVENT_DETECTED", siteId, message: ev.message, detail: { type: ev.type, ref: ev.ref, ...(ev as DetectedSiteEventWithDetail).detail } }, ctx.now);
        }
        const message = `Passage du superviseur lancé pour ${site?.name ?? siteId} : ${result.newRecommendations} nouvelle(s) recommandation(s), ${result.updatedRecommendations} mise(s) à jour.`;
        await record(
          {
            type: "PASS_TRIGGERED",
            siteId,
            message,
            detail: { passId: result.passId, newRecommendations: result.newRecommendations, updatedRecommendations: result.updatedRecommendations },
          },
          ctx.now,
        );
        out.processed += 1;
        out.notes.push(message);
      } catch (e) {
        out.errors.push(`Événements du site ${siteId} : ${messageOf(e)}`);
      }
    }
  } catch (e) {
    out.errors.push(`Étape des événements : ${messageOf(e)}`);
  }
  return out;
}

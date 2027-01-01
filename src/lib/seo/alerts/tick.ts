/**
 * Tour d'évaluation des alertes SEO (worker, toutes les 5 minutes) : pour chaque site actif, évalue les règles à partir
 * des derniers relevés de positions, audits et données Search Console, enregistre les SeoAlert qui en résultent et résout
 * celles dont la condition a disparu. Renvoie le nombre d'alertes créées, rouvertes ou résolues.
 *
 * Les alertes « page en erreur » appartiennent à la sonde des pages : ce tour n'y touche jamais.
 *
 * Quasi instantané quand rien ne change : une empreinte par site (quelques agrégats) est gardée en mémoire ; identique à
 * celle du dernier passage réussi, le site est sauté. Après l'échec d'un évaluateur, l'empreinte n'est pas enregistrée
 * (nouvelle tentative au tick suivant) et les alertes de cet évaluateur ne sont PAS résolues.
 */
import { prisma } from "@/lib/db";
import { evaluateAuditAlerts } from "./audit-eval";
import { evaluateAnomalyAlerts } from "./anomaly-eval";
import { dispatchSeoAlertEmails } from "./email";
import { ANOMALY_EVAL_KINDS, AUDIT_EVAL_KINDS, GSC_EVAL_KINDS, RANK_EVAL_KINDS, type EvalInput, type EvaluationResult } from "./eval-types";
import { evaluateGscAlerts } from "./gsc-eval";
import { evaluateRankAlerts } from "./rank-eval";
import { listAlertRules } from "./rules-admin";
import { getSiteAlertSettings } from "./site-settings";
import { loadOpenAlerts, reconcileAlerts, type ReconcileSummary } from "./store";
import { buildFingerprint, localDay } from "./tick-fingerprint";
import type { SeoAlertKind } from "./types";

interface Evaluator {
  kinds: readonly SeoAlertKind[];
  run: (input: EvalInput) => Promise<EvaluationResult>;
}

const EVALUATORS: readonly Evaluator[] = [
  { kinds: RANK_EVAL_KINDS, run: (input) => evaluateRankAlerts(input) },
  { kinds: GSC_EVAL_KINDS, run: (input) => evaluateGscAlerts(input) },
  { kinds: AUDIT_EVAL_KINDS, run: (input) => evaluateAuditAlerts(input) },
  { kinds: ANOMALY_EVAL_KINDS, run: (input) => evaluateAnomalyAlerts(input) },
];

/** Dernière empreinte réussie par site (perdue au redémarrage du worker : le premier tour réévalue tout). */
const lastFingerprint = new Map<string, string>();

/** Vide la mémoire des empreintes (tests). */
export function resetTickMemory(): void {
  lastFingerprint.clear();
}

export interface SeoAlertsTickDeps {
  now?: Date;
}

async function computeFingerprint(siteId: string, now: Date): Promise<string> {
  const [rank, audit, gsc, gscSync, settings, rules, keywords, competitorCount] = await Promise.all([
    // Index [siteId, weekStart, device] : le plus récent lundi, puis le nombre, dernière écriture, confirmation et statuts de cette semaine.
    (async () => {
      const last = await prisma.seoRankCheck.aggregate({ where: { siteId }, _max: { weekStart: true } });
      const week = last._max.weekStart;
      if (!week) return { week, checks: 0, at: null, confirmedAt: null, statusSummary: null };
      // Bornée à cette semaine : une confirmation `:cf` ou transition `status`/`confirmStatus` fait aussitôt avancer l'empreinte.
      const [inWeek, byStatus] = await Promise.all([
        prisma.seoRankCheck.aggregate({
          where: { siteId, weekStart: week },
          _count: { _all: true },
          _max: { checkedAt: true, confirmedAt: true },
        }),
        prisma.seoRankCheck.groupBy({
          by: ["status", "confirmStatus"],
          where: { siteId, weekStart: week },
          _count: { _all: true },
        }),
      ]);
      const statusSummary = byStatus
        .map((g) => `${g.status}:${g.confirmStatus}:${g._count._all}`)
        .sort()
        .join(",");
      return { week, checks: inWeek._count._all, at: inWeek._max.checkedAt, confirmedAt: inWeek._max.confirmedAt, statusSummary };
    })(),
    prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS" }, orderBy: [{ finishedAt: "desc" }, { queuedAt: "desc" }], select: { id: true, finishedAt: true } }),
    prisma.gscDay.aggregate({ where: { siteId }, _max: { date: true } }),
    prisma.seoSyncRun.aggregate({ where: { siteId, source: "GSC", status: "SUCCESS" }, _max: { finishedAt: true } }),
    prisma.seoSiteAlertSettings.findUnique({ where: { siteId }, select: { updatedAt: true } }),
    prisma.seoAlertRule.aggregate({ where: { siteId }, _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.seoKeyword.aggregate({ where: { seoSiteId: siteId }, _max: { updatedAt: true } }),
    prisma.siteCompetitor.count({ where: { siteId } }),
  ]);
  return buildFingerprint({
    lastRankWeek: rank.week,
    lastRankWeekChecks: rank.checks,
    lastRankCheckAt: rank.at,
    lastRankConfirmedAt: rank.confirmedAt,
    lastRankStatusSummary: rank.statusSummary,
    lastAuditId: audit?.id ?? null,
    lastAuditFinishedAt: audit?.finishedAt ?? null,
    lastGscDate: gsc._max.date,
    lastGscSyncAt: gscSync._max.finishedAt,
    settingsUpdatedAt: settings?.updatedAt ?? null,
    ruleCount: rules._count._all,
    rulesUpdatedAt: rules._max.updatedAt,
    keywordsUpdatedAt: keywords._max.updatedAt,
    competitorCount,
    today: localDay(now),
  });
}

const changed = (s: ReconcileSummary) => s.created + s.reopened + s.resolved;

/** Message sans secret : seul le texte de l'erreur est journalisé, jamais l'objet entier. */
function logFailure(siteId: string, err: unknown): void {
  console.error(`[alertes SEO] site ${siteId} : ${err instanceof Error ? err.message : "erreur inconnue"}`);
}

/** Traite un site ; renvoie le nombre d'alertes changées et si tout s'est bien passé. */
async function processSite(site: { id: string; name: string; domain: string }, now: Date): Promise<{ count: number; ok: boolean }> {
  const settings = await getSiteAlertSettings(site.id);
  let count = 0;
  let ok = true;

  if (!settings.enabled) {
    // Site coupé : plus aucune alerte ouverte des types évalués (les alertes de la sonde restent à la sonde).
    for (const ev of EVALUATORS) {
      try {
        count += changed(await reconcileAlerts({ siteId: site.id, kinds: ev.kinds, candidates: [], keepKeys: [], now }));
      } catch (err) {
        ok = false;
        logFailure(site.id, err);
      }
    }
    return { count, ok };
  }

  const rules = await listAlertRules(site.id);
  for (const ev of EVALUATORS) {
    try {
      const openAlerts = await loadOpenAlerts(site.id, ev.kinds);
      const result = await ev.run({ site, settings, rules, openAlerts, now });
      count += changed(
        await reconcileAlerts({
          siteId: site.id,
          kinds: ev.kinds,
          candidates: result.candidates,
          keepKeys: result.keepKeys,
          ...(result.keepCurrent ? { keepCurrent: result.keepCurrent } : {}),
          ...(result.returnedKeys ? { returnedKeys: result.returnedKeys } : {}),
          ...(result.resolveCauses ? { resolveCauses: result.resolveCauses } : {}),
          now,
        }),
      );
    } catch (err) {
      ok = false;
      logFailure(site.id, err);
    }
  }
  return { count, ok };
}

export async function seoAlertsTick(deps: SeoAlertsTickDeps = {}): Promise<number> {
  const now = deps.now ?? new Date();
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true, domain: true }, orderBy: { createdAt: "asc" } });

  const active = new Set(sites.map((s) => s.id));
  for (const id of [...lastFingerprint.keys()]) if (!active.has(id)) lastFingerprint.delete(id);

  let total = 0;
  for (const site of sites) {
    try {
      const fingerprint = await computeFingerprint(site.id, now);
      if (lastFingerprint.get(site.id) === fingerprint) continue;
      const { count, ok } = await processSite(site, now);
      total += count;
      if (ok) lastFingerprint.set(site.id, fingerprint);
      else lastFingerprint.delete(site.id);
    } catch (err) {
      lastFingerprint.delete(site.id);
      logFailure(site.id, err);
    }
  }
  // Alertes par e-mail (désactivées par défaut) : en dernier, une panne ici ne bloque ni les évaluations ni les alertes.
  try {
    await dispatchSeoAlertEmails({ now });
  } catch (err) {
    console.error(`[alertes SEO] e-mails : ${err instanceof Error ? err.message : "erreur inconnue"}`);
  }
  return total;
}

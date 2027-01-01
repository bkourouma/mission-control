import "dotenv/config";
import type { Account } from "@/generated/prisma/client";
import { mapLimit } from "@/lib/async";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { runAlerts } from "@/lib/alerts/engine";
import { imapConnectionFor, readSettings } from "@/lib/email/accounts";
import { watchInbox } from "@/lib/email/imap";
import { listDueAccounts, pruneOldEmails, syncAccount } from "@/lib/email/sync";
import { createPrismaSpendLedger, tryCreateDataForSeoClient } from "@/lib/dataforseo";
import { runReevaluationTick } from "@/lib/seo/audit/checks-logic-recalc-tick";
import { interruptRunningAudit, runAuditQueue, scheduleAudits } from "@/lib/seo/audit/job-tick";
import { seoPageProbeTick as probeSeoPages } from "@/lib/seo/alerts/probe-tick";
import { seoAlertsTick as evaluateSeoAlerts } from "@/lib/seo/alerts/tick";
import { seoIndexationAlertsTick as evaluateIndexationAlerts } from "@/lib/seo/alerts/indexation-tick";
import { scheduleIndexationInspections } from "@/lib/seo/indexation/schedule";
import { seoReportsTick as produceSeoReports } from "@/lib/seo/reports/tick";
import { sharedGscClient } from "@/lib/gsc";
import { searchRangeOf } from "@/lib/search";
import { createAudit } from "@/lib/seo-audits";
import { autopilotTick as autopilotRun } from "@/lib/seo-autopilot";
import { runGa4Imports } from "@/lib/seo/ga4-import";
import { runGscImports } from "@/lib/seo/gsc-import";
import { runBingImports } from "@/lib/seo/bing/sync";
import { refreshKeywordMetrics } from "@/lib/seo/keyword-metrics";
import { runPendingPurges } from "@/lib/seo/purge";
import { collectRanks, countOnDemandPending, ingestPending } from "@/lib/seo/rank-collect";
import { runOnDemandTick } from "@/lib/seo/rank-on-demand";
import { collectDailyRanks } from "@/lib/seo/rank-daily/collect";
import { pruneRankResults } from "@/lib/seo/rank-retention";
import { purgerInstantanes } from "@/lib/seo/page-live/snapshots";
import { purgerTop10Anciens } from "@/lib/seo/serp-historique/retention";
import { recomputeDueCtrCurves } from "@/lib/seo/rank-ctr-due";
import { pruneSeoFieldData } from "@/lib/seo/field-retention";
import { checkCompetitorSitemapsWeekly } from "@/lib/seo/competitors-pages";
import { isCompetitorHistoryAutoEnabled, refreshCompetitorSnapshotsMonthly } from "@/lib/seo/competitors-history";
import { runDueVisibilitySchedules } from "@/lib/seo/ai-visibility/schedule";
import { syncAllAiReferrals } from "@/lib/seo/ai-referrals";
import { cleanupSiteFormRequests } from "@/lib/crm/site-forms";
import { adoptOrphans, countOrphanKeywords } from "@/lib/seo/site-keywords";
import { isAutopilotCycleEnabled } from "@/lib/seo/autopilote/config";
import { runAutopilotCycle } from "@/lib/seo/autopilote/cycle";
import { collectionTick } from "@/lib/seo/operations/collectes";
import { runEvidenceRefresh } from "@/lib/seo/operations/preuves";
import { runOutcomeMeasurements } from "@/lib/seo/operations/effets";
import { watchSiteDeployments } from "@/lib/seo/operations/deploiements";
import { tickWordPressPublications } from "@/lib/seo/operations/publication";
import { runReleaseCheckupsTick } from "@/lib/seo/releases/checkups";
import { refreshSiteReadinessTick } from "@/lib/seo/operations/qualification";
import { AUTOPILOT_CYCLE_INTERVAL_MS } from "@/lib/seo/autopilote/types";
import { syncAllSitesNews } from "@/lib/seo/superviseur/blog/sync";
import { publishDueApiBlogs } from "@/lib/seo/superviseur/blog/api-publication";
import { runCentreAutoTick } from "@/lib/seo/superviseur/centre/automatisation";
import { isCentreAutoActive } from "@/lib/seo/superviseur/centre/automatisation-config";
import { isSupervisorEnabled } from "@/lib/seo/superviseur/config";
import { closeStaleExecutions } from "@/lib/seo/superviseur/executeurs/reprise";
import { creerEntretienChat } from "@/lib/seo/chat/entretien";
import { runSupervisorPass } from "@/lib/seo/superviseur/passage";
import { followPullRequests } from "@/lib/seo/superviseur/suivi-pr";
import { PR_FOLLOW_INTERVAL_MS, SUPERVISOR_PASS_INTERVAL_MS } from "@/lib/seo/superviseur/types";
import { listSites, sharedClient } from "@/lib/umami";
import { channelLabel, listDueChannels, pruneVideoSnapshots, syncChannel } from "@/lib/youtube/sync";
import { runEventAutomationsTick } from "@/lib/crm/automations";

/**
 * Worker de synchronisation — à lancer À CÔTÉ du site (`npm run dev:all` en dev, un 2ᵉ processus pm2 en prod).
 *
 *  1. Sondage de secours : toutes les N secondes (SYNC_INTERVAL_SECONDS), synchronise les comptes « dus »
 *     (Gmail : incrémental via l'historique ; IMAP : nouveaux UID + statuts).
 *  2. Temps réel IMAP : une connexion IDLE par compte IMAP ; dès que le serveur signale un changement,
 *     on synchronise ce compte sans attendre le prochain sondage.
 *  3. Entretien : purge horaire des vieux emails archivés.
 */

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const intervalMs = getEnv().SYNC_INTERVAL_SECONDS * 1000;

async function runSync(account: Pick<Account, "id" | "label">) {
  const r = await syncAccount(account.id);
  if (r.skipped) return;
  if (!r.ok) log(`✗ ${account.label} — ${r.error}`);
  else if (r.created || r.removed || r.updated) {
    log(`✓ ${account.label} — +${r.created} nouveau(x), ${r.removed} retiré(s), non lus : ${r.unreadCount}${r.urgentCreated ? `, dont ${r.urgentCreated} URGENT` : ""}`);
  }
}

// ── 1. Sondage ───────────────────────────────────────────────

async function crmAutomationsTick() {
  try {
    const res = await runEventAutomationsTick();
    if (res.remindersSent > 0 || res.thanksSent > 0) {
      log(`📅 Événements : ${res.remindersSent} rappel(s) J-1, ${res.thanksSent} remerciement(s) J+1 envoyés`);
    }
  } catch (err) {
    log(`✗ automations événements : ${(err as Error).message}`);
  }
}

let polling = false;
async function poll() {
  if (polling) return; // un tour lent ne doit pas se chevaucher avec le suivant
  polling = true;
  try {
    const due = await listDueAccounts(intervalMs);
    await mapLimit(due, 2, (a) => runSync(a));
  } catch (err) {
    log(`✗ sondage : ${(err as Error).message}`);
  } finally {
    polling = false;
  }
}

// ── 2. Temps réel IMAP (IDLE) ────────────────────────────────

interface Watcher {
  stop: () => Promise<void>;
  /** Identifiants avec lesquels la connexion a été ouverte : s'ils changent, on reconnecte. */
  credentialsEnc: string;
}
const watchers = new Map<string, Watcher>();

function startWatcher(account: Account) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let handle: { close: () => Promise<void> } | undefined;
  let attempt = 0;
  let debounce: NodeJS.Timeout | undefined;

  const onActivity = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void runSync(account), 2000); // regroupe les rafales d'événements
  };

  const connect = async () => {
    if (stopped) return;
    try {
      handle = await watchInbox(imapConnectionFor(account), {
        onActivity,
        onClose: () => {
          handle = undefined;
          scheduleReconnect();
        },
      });
      if (attempt > 0) log(`↺ IDLE reconnecté : ${account.label}`);
      attempt = 0;
    } catch {
      scheduleReconnect();
    }
  };
  const scheduleReconnect = () => {
    if (stopped) return;
    attempt++;
    // 5 s, 10 s, 20 s… plafonné à 5 min : un serveur en panne n'est pas martelé.
    timer = setTimeout(connect, Math.min(5_000 * 2 ** (attempt - 1), 300_000));
  };

  void connect();
  return {
    credentialsEnc: account.credentialsEnc,
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(debounce);
      await handle?.close();
    },
  } satisfies Watcher;
}

/** Aligne les connexions IDLE sur les comptes IMAP actifs (ajout / suppression / pause à chaud). */
async function reconcileWatchers() {
  try {
    const accounts = await prisma.account.findMany({
      where: { provider: "IMAP", enabled: true, status: { not: "NEEDS_REAUTH" } },
    });
    const wanted = new Map(accounts.filter((a) => !readSettings(a).demo).map((a) => [a.id, a]));

    for (const [id, w] of watchers) {
      if (wanted.get(id)?.credentialsEnc !== w.credentialsEnc) {
        await w.stop();
        watchers.delete(id);
      }
    }
    for (const [id, account] of wanted) {
      if (!watchers.has(id)) {
        watchers.set(id, startWatcher(account));
        log(`👂 IDLE actif : ${account.label}`);
      }
    }
  } catch (err) {
    log(`✗ IDLE : ${(err as Error).message}`);
  }
}

// ── 2 bis. Alertes WhatsApp ──────────────────────────────────

let alerting = false;
async function alertsTick() {
  if (alerting) return;
  alerting = true;
  try {
    const r = await runAlerts();
    if (r.status === "sent") log(`📲 Alerte WhatsApp envoyée (${r.count} situation${(r.count ?? 0) > 1 ? "s" : ""})`);
    else if (r.status === "failed") log(`✗ Alerte WhatsApp non envoyée : ${r.error}`);
  } catch (err) {
    log(`✗ alertes : ${(err as Error).message}`);
  } finally {
    alerting = false;
  }
}

// ── 2 ter. YouTube ───────────────────────────────────────────

let youtubeBusy = false;
/** Chaînes « dues » (toutes les heures) : chiffres publics, nouvelles vidéos, relevés de lancement ; statistiques détaillées toutes les 6 h. */
async function youtubeTick() {
  if (youtubeBusy) return;
  youtubeBusy = true;
  try {
    for (const c of await listDueChannels()) {
      const r = await syncChannel(c.id);
      if (!r.ok) log(`✗ YouTube ${channelLabel(c)} — ${r.error}`);
    }
  } catch (err) {
    log(`✗ YouTube : ${(err as Error).message}`);
  } finally {
    youtubeBusy = false;
  }
}

// ── 2 quater. Positions Google (DataForSEO, chaque semaine) ──

/** Client DataForSEO du worker ; null sans identifiants (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD) : alors rien n'est appelé. */
function dataForSeoClient() {
  return tryCreateDataForSeoClient({ ledger: createPrismaSpendLedger() });
}

let rankBusy = false;

/**
 * Relevé quotidien OPTIONNEL des mots-clés prioritaires (désactivé par défaut, activé site par site), à la suite du relevé
 * hebdomadaire et sous le même verrou. Une exception est journalisée sans jamais bloquer le reste.
 */
/** Limites déjà journalisées aujourd'hui (une ligne par site, jour et nombre : pas de répétition toutes les 10 minutes). */
const dailyLimitLogged = new Set<string>();

async function dailyRankPass(client: ReturnType<typeof dataForSeoClient>, weeklyState: string) {
  if (!client || weeklyState === "paused" || weeklyState === "not_configured") return;
  try {
    const d = await collectDailyRanks({ client });
    if (d.posted) log(`📅 ${d.posted} relevé(s) quotidien(s) de position demandé(s) à DataForSEO`);
    if (d.uncertain) log(`⚠ ${d.uncertain} relevé(s) quotidien(s) à la création incertaine : retrouvés au prochain passage`);
    if (d.failed) log(`✗ ${d.failed} relevé(s) quotidien(s) refusé(s) par DataForSEO`);
    for (const l of d.limited) {
      const key = `${new Date().toISOString().slice(0, 10)}|${l.siteId}|${l.limitedBy}|${l.notLaunched}`;
      if (dailyLimitLogged.has(key)) continue;
      if (dailyLimitLogged.size > 500) dailyLimitLogged.clear();
      dailyLimitLogged.add(key);
      log(`⏸ Relevé quotidien limité (${l.limitedBy}) : ${l.notLaunched} relevé(s) non lancé(s) aujourd'hui`);
    }
    if (d.error) log(`✗ relevé quotidien de position : ${d.error}`);
  } catch (err) {
    log(`✗ relevé quotidien de position : ${(err as Error).message}`);
  }
}

/**
 * Relevé des positions (file standard DataForSEO, top 100, mobile + ordinateur), toutes les 10 minutes : récupère les relevés
 * prêts (gratuit) puis envoie ceux de la semaine (lundi UTC) qui manquent. Une seule collecte par mot-clé, appareil, lieu et
 * semaine ; reprenable après un redémarrage ; en pause quand le plafond mensuel est atteint ; sans identifiants : rien n'est appelé.
 */
async function rankTick() {
  if (rankBusy) return;
  rankBusy = true;
  try {
    const client = dataForSeoClient();
    const r = await collectRanks({ client });
    if (r.ingested) log(`🔎 ${r.ingested} relevé(s) de position enregistré(s)`);
    if (r.posted) log(`📤 ${r.posted} relevé(s) de position demandé(s) à DataForSEO (semaine du ${r.weekStart})`);
    if (r.confirmationsPosted) log(`🔁 ${r.confirmationsPosted} confirmation(s) de position (:cf) demandée(s) à DataForSEO`);
    if (r.uncertain) log(`⚠ ${r.uncertain} relevé(s) de position à la création incertaine : retrouvés au prochain passage`);
    if (r.failed) log(`✗ ${r.failed} relevé(s) de position refusé(s) par DataForSEO`);
    if (r.state === "paused") log("⏸ Relevés de position en pause : plafond mensuel DataForSEO atteint");
    if (r.error && r.state !== "not_configured") log(`✗ relevé de position : ${r.error}`);
    await dailyRankPass(client, r.state);
  } catch (err) {
    log(`✗ relevé de position : ${(err as Error).message}`);
  } finally {
    rankBusy = false;
  }
}

/**
 * Relevés de position à la demande : toutes les minutes, ne fait rien (aucun appel réseau) tant qu'aucun relevé à la demande n'est
 * en attente ; sinon récupère les résultats prêts (gratuit, sans envoi ni plafond). Partage le verrou de `rankTick`.
 */
async function onDemandTick() {
  await runOnDemandTick({
    isBusy: () => rankBusy,
    setBusy: (busy) => {
      rankBusy = busy;
    },
    getClient: dataForSeoClient,
    countPending: () => countOnDemandPending(),
    ingestPending,
    log,
  });
}

let metricsBusy = false;
/** Métriques des mots-clés (volume, difficulté, intention, CPC) : au plus une fois par mois et par mot-clé, par lots de 700. */
async function metricsTick() {
  if (metricsBusy) return;
  metricsBusy = true;
  try {
    const r = await refreshKeywordMetrics({ client: dataForSeoClient() });
    if (r.updated) log(`📊 ${r.updated} métrique(s) de mot-clé rafraîchie(s) (${r.batches} lot(s))`);
    if (r.capReached) log("⏸ Métriques de mots-clés interrompues : plafond mensuel DataForSEO atteint");
    if (r.error) log(`✗ métriques de mots-clés : ${r.error}`);
  } catch (err) {
    log(`✗ métriques de mots-clés : ${(err as Error).message}`);
  } finally {
    metricsBusy = false;
  }
}

let retentionBusy = false;
/** Rétention : top 100 complet pour les 2 dernières semaines, puis top 20 + domaines des concurrents suivis (UPDATE de `results`). */
async function retentionTick() {
  if (retentionBusy) return;
  retentionBusy = true;
  try {
    const forms = await cleanupSiteFormRequests().catch(() => {
      log("✗ rétention des demandes de sites différée");
      return null;
    });
    if (forms && forms.testDeleted + forms.realDeleted > 0)
      log(`🧹 demandes de sites : ${forms.testDeleted} recette(s) et ${forms.realDeleted} demande(s) traitée(s) expirées supprimées`);
    const r = await pruneRankResults({ now: new Date() });
    if (r.updated) log(`🧹 ${r.updated} relevé(s) de position ancien(s) réduit(s) au top 20 et aux concurrents`);
    const instantanes = await purgerInstantanes();
    if (instantanes > 0) log(`🧹 ${instantanes} instantané(s) de page de plus de 90 jours supprimé(s)`);
    const top10 = await purgerTop10Anciens({ now: new Date() });
    if (top10 > 0) log(`🧹 ${top10} relevé(s) du top 10 de plus de 180 jours supprimé(s)`);
  } catch (err) {
    log(`✗ rétention des relevés : ${(err as Error).message}`);
  } finally {
    retentionBusy = false;
  }
}

let fieldRetentionBusy = false;
/** Rétention des mesures de terrain (vitesse réelle, passages de robots) : supprime les jours de plus de 13 mois. Une fois par jour et au démarrage. */
async function fieldRetentionTick() {
  if (fieldRetentionBusy) return;
  fieldRetentionBusy = true;
  try {
    const r = await pruneSeoFieldData();
    if (r.webVitals + r.botVisits > 0)
      log(`🧹 mesures de terrain : ${r.webVitals} jour(s) de vitesse réelle et ${r.botVisits} jour(s) de passages de robots de plus de 13 mois supprimés`);
  } catch (err) {
    log(`✗ rétention des mesures de terrain : ${(err as Error).message}`);
  } finally {
    fieldRetentionBusy = false;
  }
}

/**
 * Mots-clés hérités sans rattachement au Site (seoSiteId nul) : ceux dont l'identifiant correspond à un site du module sont
 * rattachés ; les autres sont comptés et signalés (jamais supprimés), visibles par GET /api/seo/mots-cles-orphelins.
 */
async function orphansCheck() {
  try {
    if (!(await countOrphanKeywords())) return;
    const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true } });
    let adopted = 0;
    for (const s of sites) adopted += (await adoptOrphans(s.id).catch(() => ({ adopted: 0 }))).adopted;
    if (adopted) log(`🔗 ${adopted} mot(s)-clé(s) hérité(s) rattaché(s) à leur site`);
    const left = await countOrphanKeywords();
    if (left) log(`⚠ ${left} mot(s)-clé(s) sans site rattaché (conservés, voir /api/seo/mots-cles-orphelins)`);
  } catch (err) {
    log(`✗ mots-clés orphelins : ${(err as Error).message}`);
  }
}

// ── 2 quinquies. Module SEO : imports Search Console et GA4 ──

let purgeBusy = false;
/**
 * Reprend les purges de données (changement de propriété Search Console / GA4) dont le processus s'est arrêté : marqueur au signe
 * de vie périmé. Une requête indexée quand il n'y a rien à faire. Appelée au début de chaque tour SEO et toutes les minutes.
 */
async function purgeTick() {
  if (purgeBusy) return;
  purgeBusy = true;
  try {
    const n = await runPendingPurges();
    if (n) log(`🧹 ${n} purge(s) de données SEO reprise(s) et terminée(s)`);
  } catch (err) {
    log(`✗ purge SEO : ${(err as Error).message}`);
  } finally {
    purgeBusy = false;
  }
}

let seoBusy = false;
/**
 * Imports du module SEO, toutes les heures : Search Console (clics, impressions, CTR, position), GA4 (sessions et
 * conversions organiques) puis Bing Webmaster Tools (une collecte par site et par jour). Les deux sont indépendants : l'échec de l'un n'empêche pas l'autre. Ils sont idempotents et
 * rapides quand il n'y a rien à faire ; leurs collectes sont tracées dans `SeoSyncRun` (3 tentatives, puis FAILED).
 */
async function seoTick() {
  if (seoBusy) return;
  seoBusy = true;
  try {
    void purgeTick(); // lance la reprise d'une purge interrompue AVANT les imports, sans les attendre (ils sautent les sites en cours de purge)
    for (const [label, run] of [
      ["Search Console", runGscImports],
      ["GA4", runGa4Imports],
      ["Bing Webmaster", () => runBingImports()],
    ] as const) {
      try {
        const r = await run();
        if (r.rows) log(`📈 ${label} : ${r.rows} ligne(s) importée(s) sur ${r.sites} site(s)`);
        if (r.failures) log(`✗ ${label} : ${r.failures} site(s) en échec`);
      } catch (err) {
        log(`✗ ${label} : ${(err as Error).message}`);
      }
    }
  } finally {
    seoBusy = false;
  }
}

// ── 2 sexies. Module SEO : audit technique ───────────────────

let auditScheduling = false;
/**
 * Planification des audits (toutes les 5 minutes) : repère les audits sans signe de vie depuis 30 minutes (FAILED), puis met en
 * file un audit pour chaque site non archivé dont l'heure est passée. Idempotent et quasi instantané quand il n'y a rien à faire.
 */
async function auditScheduleTick() {
  if (auditScheduling) return;
  auditScheduling = true;
  try {
    const r = await scheduleAudits();
    if (r.failedStale) log(`⚠ ${r.failedStale} audit(s) SEO sans signe de vie depuis 30 min : arrêté(s)`);
    if (r.enqueued) log(`🕷 ${r.enqueued} audit(s) SEO mis en file`);
  } catch (err) {
    log(`✗ planification des audits SEO : ${(err as Error).message}`);
  } finally {
    auditScheduling = false;
  }
}

let auditRunning = false;
/**
 * Exécution des audits en file (toutes les 30 secondes, et au démarrage) : UN SEUL audit à la fois, qui enchaîne exploration,
 * contrôles, vitesse et rétention. Un audit long ne bloque ni la planification (minuteur à part) ni les autres minuteurs.
 */
async function auditRunTick() {
  if (auditRunning) return;
  auditRunning = true;
  try {
    const n = await runAuditQueue();
    if (n) log(`🕷 ${n} audit(s) SEO traité(s)`);
  } catch (err) {
    log(`✗ audit SEO : ${(err as Error).message}`);
  } finally {
    auditRunning = false;
  }
}

let auditReevaluating = false;
/**
 * Réévaluation des contrôles d'un audit terminé (toutes les 15 secondes, et au démarrage) : traite les demandes posées en base
 * par les routes (SiteAudit.reevaluateRequestedAt). Le calcul se fait ICI, jamais dans le processus web. Quasi instantané quand
 * il n'y a aucune demande ; ne chevauche jamais le tour précédent.
 */
async function auditReevaluateTick() {
  if (auditReevaluating) return;
  auditReevaluating = true;
  try {
    const n = await runReevaluationTick();
    if (n) log(`🔁 ${n} audit(s) SEO réévalué(s)`);
  } catch (err) {
    log(`✗ réévaluation des audits SEO : ${(err as Error).name}`);
  } finally {
    auditReevaluating = false;
  }
}

// ── 2 septies. Module SEO : alertes, sonde des pages et rapports ──

let seoAlertsBusy = false;
/** Alertes SEO (toutes les 5 minutes) : évaluation des règles, enregistrement et résolution des alertes. */
async function seoAlertsTick() {
  if (seoAlertsBusy) return;
  seoAlertsBusy = true;
  try {
    const n = await evaluateSeoAlerts();
    if (n > 0) log(`🔎 ${n} alerte(s) SEO traitée(s)`);
  } catch (err) {
    log(`✗ alertes SEO : ${(err as Error).message}`);
  } finally {
    seoAlertsBusy = false;
  }
}

let seoProbeBusy = false;
/** Sonde des pages (toutes les 30 minutes) : accueil et pages cibles de chaque site. */
async function seoPageProbeTick() {
  if (seoProbeBusy) return;
  seoProbeBusy = true;
  try {
    const n = await probeSeoPages();
    if (n > 0) log(`🔎 ${n} page(s) SEO contrôlée(s)`);
  } catch (err) {
    log(`✗ sonde des pages SEO : ${(err as Error).message}`);
  } finally {
    seoProbeBusy = false;
  }
}

let seoIndexationBusy = false;
/** Alertes « page importante non indexée » (toutes les 30 minutes) : lecture des inspections déjà enregistrées, aucune inspection lancée. */
async function seoIndexationAlertsTick() {
  if (seoIndexationBusy) return;
  seoIndexationBusy = true;
  try {
    const n = await evaluateIndexationAlerts();
    if (n > 0) log(`🔎 ${n} alerte(s) d'indexation SEO traitée(s)`);
  } catch (err) {
    log(`✗ alertes d'indexation SEO : ${(err as Error).name}`);
  } finally {
    seoIndexationBusy = false;
  }
}

let seoInspectionsBusy = false;
/** Inspections Search Console de l'accueil et des pages importantes (toutes les heures) : mise en file des pages vérifiées il y a plus de 7 jours. */
async function seoIndexationInspectionsTick() {
  if (seoInspectionsBusy) return;
  seoInspectionsBusy = true;
  try {
    const n = await scheduleIndexationInspections();
    if (n > 0) log(`🔎 ${n} inspection(s) d'indexation mise(s) en file`);
  } catch (err) {
    log(`✗ inspections d'indexation SEO : ${(err as Error).name}`);
  } finally {
    seoInspectionsBusy = false;
  }
}

let seoReportsBusy = false;
/** Rapports SEO (toutes les 5 minutes) : production des rapports échus, puis envoi. */
async function seoReportsTick() {
  if (seoReportsBusy) return;
  seoReportsBusy = true;
  try {
    const n = await produceSeoReports();
    if (n > 0) log(`📑 ${n} rapport(s) SEO traité(s)`);
  } catch (err) {
    log(`✗ rapports SEO : ${(err as Error).message}`);
  } finally {
    seoReportsBusy = false;
  }
}

// ── 2 octies. Pilote automatique SEO (analyses planifiées → pull requests à relire) ──

let autopilotBusy = false;
/** Confie les recommandations des analyses terminées, puis lance les analyses dues des sites activés. Jamais de fusion. */
async function autopilotTick() {
  if (autopilotBusy) return;
  autopilotBusy = true;
  try {
    const umami = sharedClient();
    const r = await autopilotRun({
      sites: async () => (umami ? await listSites(umami) : null),
      launchAudit: (site) => createAudit(sharedGscClient(), site, searchRangeOf("30d"), fetch, Date.now()),
      runUrl: (id) => `${getEnv().APP_URL.replace(/\/+$/, "")}/runs/${id}`,
    });
    for (const d of r.launched) log(`🤖 Pilote SEO : analyse lancée pour ${d}`);
    if (r.delegated) log(`🤖 Pilote SEO : ${r.delegated} recommandation(s) confiée(s) à Claude`);
    for (const n of r.notes) log(`🤖 Pilote SEO — ${n}`);
  } catch (err) {
    log(`✗ pilote SEO : ${(err as Error).message}`);
  } finally {
    autopilotBusy = false;
  }
}

// ── 2 nonies. Superviseur SEO (boîte de réception unique des recommandations) ──

let supervisorBusy = false;
/**
 * Passage du superviseur (toutes les heures) : inspecte les sites et dépose les recommandations dans la boîte de réception
 * (lectures de la base uniquement, aucune IA, aucun service payant), et résout celles dont la situation a disparu.
 * MC_SEO_SUPERVISOR_ENABLED (src/lib/seo/superviseur/config.ts) : activé par défaut quand la variable est absente ou vide (sauf pendant
 * les tests) ; quand elle est renseignée, seules les valeurs vraies reconnues (1, true, oui, on, yes, enabled, actif…) activent, toute autre
 * valeur non vide (false, faux, désactivé, une faute de frappe…) désactive. Ne lance jamais d'exécution : l'utilisateur approuve.
 */
let blogNewsBusy = false;
/** Veille d'actualité pour les blogs de chaque site (Serper / RSS) : toutes les 6 heures en arrière-plan. */
async function blogNewsTick() {
  if (blogNewsBusy) return;
  blogNewsBusy = true;
  try {
    const { checked, created } = await syncAllSitesNews();
    if (created > 0) log(`📰 Veille blog : ${created} nouvelle(s) actualité(s) sur ${checked} site(s)`);
  } catch (err) {
    log(`✗ veille blog : ${(err as Error).message}`);
  } finally {
    blogNewsBusy = false;
  }
}

let blogApiBusy = false;
/** Blog des sites publiés par API (Alliance Consultants) : un article toutes les 48 h, rédigé par l'IA puis envoyé par jeton. Vérifié toutes les 30 minutes. */
async function blogApiTick() {
  if (blogApiBusy) return;
  blogApiBusy = true;
  try {
    for (const r of await publishDueApiBlogs({ log })) {
      if (r.status === "published") log(`📝 Blog API : article publié pour ${r.site} — ${r.url} (${r.costUsd.toFixed(3)} $)`);
      else if (r.status === "failed") log(`✗ Blog API ${r.site} : ${r.reason}`);
    }
  } catch (err) {
    log(`✗ blog API : ${(err as Error).message}`);
  } finally {
    blogApiBusy = false;
  }
}

async function supervisorTick() {
  if (supervisorBusy || !isSupervisorEnabled()) return;
  supervisorBusy = true;
  try {
    const r = await runSupervisorPass({ trigger: "AUTO" });
    if (r.newRecommendations) log(`🧭 Superviseur SEO : ${r.newRecommendations} nouvelle(s) recommandation(s) sur ${r.sitesChecked} site(s)`);
    if (r.resolved) log(`🧭 Superviseur SEO : ${r.resolved} recommandation(s) résolue(s) (situation disparue de sa source)`);
    for (const e of r.errors) log(`✗ superviseur SEO : ${e}`);
  } catch (err) {
    log(`✗ superviseur SEO : ${(err as Error).message}`);
  } finally {
    supervisorBusy = false;
  }
}

let prFollowBusy = false;
/** Suivi des pull requests des recommandations (toutes les 10 minutes) : état de la PR et de la CI, avancement des statuts. Sans coût. */
async function prFollowTick() {
  if (prFollowBusy || !isSupervisorEnabled()) return;
  prFollowBusy = true;
  try {
    const r = await followPullRequests();
    if (r.updated) log(`🔀 Superviseur SEO : ${r.updated} pull request(s) suivie(s) mise(s) à jour`);
    for (const e of r.errors) log(`✗ suivi des PR : ${e}`);
  } catch (err) {
    log(`✗ suivi des PR : ${(err as Error).message}`);
  } finally {
    prFollowBusy = false;
  }
}

/** Automatisation du centre de pilotage du superviseur : toutes les 5 minutes. */
const CENTRE_AUTO_INTERVAL_MS = 5 * 60_000;
let centreAutoBusy = false;
/**
 * Centre de pilotage : lance les actions SEO dues et relance les échecs récents selon les règles d'automatisation
 * (src/lib/seo/superviseur/centre/automatisation.ts). Gratuites actives par défaut ; payantes seulement avec règle active ET plafond.
 * Piloté par MC_SEO_CENTRE_AUTO_ENABLED (absent = actif, sauf tests) et coupé avec le superviseur (MC_SEO_SUPERVISOR_ENABLED). Ne lève jamais.
 */
async function centreAutoTick() {
  if (centreAutoBusy || !isCentreAutoActive()) return;
  centreAutoBusy = true;
  try {
    const r = await runCentreAutoTick();
    if (r.lances || r.relances) log(`🎛️ Centre de pilotage : ${r.lances} lancement(s) automatique(s), ${r.relances} relance(s)`);
    if (r.refuses) log(`🎛️ Centre de pilotage : ${r.refuses} lancement(s) refusé(s) (devis, plafond ou site indisponible)`);
    if (r.erreurs) log(`✗ centre de pilotage : ${r.erreurs} erreur(s) pendant le passage`);
  } catch (err) {
    log(`✗ centre de pilotage : ${(err as Error).message}`);
  } finally {
    centreAutoBusy = false;
  }
}

let staleExecBusy = false;
/**
 * Reprise des exécutions du superviseur restées « en cours » sans signe de vie (processus tué, redémarrage), toutes les 5 minutes.
 * Tourne même quand le passage horaire est désactivé (MC_SEO_SUPERVISOR_ENABLED) : une exécution lancée à la main doit pouvoir être refermée.
 */
async function staleExecutionsTick() {
  if (staleExecBusy) return;
  staleExecBusy = true;
  try {
    const { closed, retried, released } = await closeStaleExecutions();
    if (closed || retried || released) log(`🧭 Superviseur SEO : ${closed} exécution(s) interrompue(s) refermée(s), ${retried} relancée(s), ${released} libérée(s)`);
  } catch (err) {
    log(`✗ reprise des exécutions du superviseur : ${(err as Error).message}`);
  } finally {
    staleExecBusy = false;
  }
}

/**
 * Entretien du chat avec le superviseur SEO, toutes les 5 minutes : confirmations expirées (plus de 24 h), puis réponses et appels d'outils
 * restés « en cours » après une coupure du serveur refermés (plus de 10 minutes). Ne lève jamais, ne se chevauche pas (voir `entretien.ts`).
 */
const chatTick = creerEntretienChat({ log, pieces: () => import("@/lib/seo/chat/pieces-jointes/extraction").then((m) => m.entretenirPiecesJointes()) });

// ── 2 decies. Autopilote SEO (autonomie complète) ────────────

let autopilotCycleBusy = false;
/**
 * Cycle de l'autopilote SEO (toutes les 2 minutes) : détecte les événements, approuve ce que la politique autorise, fait vérifier puis
 * fusionner les pull requests, suit le déploiement, contrôle le site en ligne et annule ce qui a mal tourné. Les étapes de surveillance
 * continuent quand la politique est désactivée ; les autres sont ignorées. Mise en service volontaire : il faut le superviseur actif
 * (isSupervisorEnabled) ET MC_SEO_AUTONOMY_ENABLED à une valeur vraie (isAutopilotCycleEnabled) ; absente, la variable désactive tout. Le cycle ne lève jamais ; seuls les messages non vides sont journalisés.
 */
async function autopilotCycleTick() {
  if (autopilotCycleBusy || !isSupervisorEnabled() || !isAutopilotCycleEnabled()) return;
  autopilotCycleBusy = true;
  try {
    const r = await runAutopilotCycle();
    for (const s of r.steps) {
      for (const n of s.notes) log(`🤖 Autopilote SEO — ${n}`);
      for (const e of s.errors) log(`✗ autopilote SEO : ${e}`);
    }
  } catch (err) {
    log(`✗ autopilote SEO : ${(err as Error).message}`);
  } finally {
    autopilotCycleBusy = false;
  }
}

// ── 2 undecies. Concurrents, courbes de clic, visibilité IA et visites venues des assistants ──

let ctrCurvesBusy = false;
/**
 * Courbes de taux de clic (passage quotidien, au démarrage aussi) : ne recalcule QUE les sites non archivés sans courbe ou dont une courbe
 * a plus de CTR_CURVE_MAX_AGE_DAYS jours (rank-ctr-due) : un redémarrage ne recalcule rien pour les sites à jour. Lectures de la base
 * uniquement, aucun appel payant ni réseau. Aucun site dû : aucun calcul, aucun message.
 */
async function ctrCurvesTick() {
  if (ctrCurvesBusy) return;
  ctrCurvesBusy = true;
  try {
    const r = await recomputeDueCtrCurves();
    if (r.calibrated || r.skipped || r.failed) {
      log(`📈 Courbes de clic : ${r.calibrated} site(s) calibré(s) sur ${r.sites} dû(s)${r.skipped ? `, ${r.skipped} ignoré(s) (purge en cours)` : ""}${r.failed ? `, ${r.failed} en échec` : ""}`);
    }
  } catch (err) {
    log(`✗ courbes de clic : ${(err as Error).message}`);
  } finally {
    ctrCurvesBusy = false;
  }
}

let competitorPagesBusy = false;
/**
 * Veille des sitemaps des concurrents (passage quotidien) : la fonction ne lit que les concurrents jamais contrôlés ou contrôlés il y a
 * plus de 7 jours, un par un avec une pause. Gratuit (lectures HTTP publiques des sitemaps). Sans concurrent dû : aucun message.
 */
async function competitorPagesTick() {
  if (competitorPagesBusy) return;
  competitorPagesBusy = true;
  try {
    const r = await checkCompetitorSitemapsWeekly();
    if (r.checked > 0) {
      log(`🕵️ Veille concurrents : ${r.checked} sitemap(s) contrôlé(s), ${r.newPages} nouvelle(s) page(s)${r.errors ? `, ${r.errors} erreur(s)` : ""}${r.notFound ? `, ${r.notFound} sans sitemap` : ""}`);
    }
  } catch (err) {
    log(`✗ veille concurrents : ${(err as Error).message}`);
  } finally {
    competitorPagesBusy = false;
  }
}

let competitorHistoryBusy = false;
/**
 * Instantanés mensuels des concurrents (passage quotidien) : PAYANT (DataForSEO, 1 $ au plus par passage, borné par la fonction).
 * Désactivé par défaut : il faut SEO_COMPETITOR_HISTORY_AUTO=1 (isCompetitorHistoryAutoEnabled, lue à chaque passage). Sans DataForSEO
 * configuré ou plafond mensuel atteint, la fonction s'arrête avant tout appel facturé.
 */
async function competitorHistoryTick() {
  if (competitorHistoryBusy || !isCompetitorHistoryAutoEnabled()) return;
  competitorHistoryBusy = true;
  try {
    const r = await refreshCompetitorSnapshotsMonthly();
    if (r.recorded > 0 || r.spentUsd > 0) log(`📊 Historique concurrents : ${r.recorded} instantané(s) enregistré(s), ${r.spentUsd.toFixed(2)} $ dépensé(s)`);
    if (r.stoppedByBudget) log("📊 Historique concurrents : arrêt, budget du passage atteint (reprise au prochain passage)");
  } catch (err) {
    log(`✗ historique concurrents : ${(err as Error).message}`);
  } finally {
    competitorHistoryBusy = false;
  }
}

let visibilitySchedulesBusy = false;
/**
 * Relevés de visibilité IA planifiés (toutes les 15 minutes) : lance ceux dont l'échéance est passée (planification active ET coût maximal
 * fixé par l'utilisateur ; devis vérifié avant chaque lancement). Sans planification : une seule lecture de la base, aucun message.
 */
async function visibilitySchedulesTick() {
  if (visibilitySchedulesBusy) return;
  visibilitySchedulesBusy = true;
  try {
    const r = await runDueVisibilitySchedules();
    if (r.started || r.failed) log(`🤖 Visibilité IA : ${r.started} relevé(s) planifié(s) lancé(s)${r.failed ? `, ${r.failed} en échec` : ""}`);
  } catch (err) {
    log(`✗ visibilité IA planifiée : ${(err as Error).message}`);
  } finally {
    visibilitySchedulesBusy = false;
  }
}

let aiReferralsBusy = false;
/**
 * Visites venues des assistants IA (passage quotidien) : lit Umami pour chaque site non archivé relié (3 derniers jours, 30 au premier passage).
 * Gratuit. Ne lève jamais ; sans Umami ou sans site relié, les états « non configuré / non relié » sont normaux et ne sont pas journalisés.
 */
async function aiReferralsTick() {
  if (aiReferralsBusy) return;
  aiReferralsBusy = true;
  try {
    const results = await syncAllAiReferrals(new Date());
    const days = results.reduce((n, s) => n + s.daysSynced, 0);
    const errors = results.filter((s) => s.status === "error");
    if (days > 0) log(`🤖 Visites des assistants IA : ${days} jour(s) synchronisé(s) sur ${results.filter((s) => s.status === "ok").length} site(s)`);
    if (errors.length) log(`✗ visites des assistants IA : ${errors.length} site(s) en échec${errors[0].error ? ` (${errors[0].error})` : ""}`);
  } catch (err) {
    log(`✗ visites des assistants IA : ${(err as Error).message}`);
  } finally {
    aiReferralsBusy = false;
  }
}

// ── 3. Démarrage / arrêt ─────────────────────────────────────

let operationsBusy = false;
let lastOperationsReview = 0;
const operationsShutdown = new AbortController();
async function operationsTick() {
  if (operationsBusy) return;
  operationsBusy = true;
  try {
    await refreshSiteReadinessTick().catch(() => log("✗ opérations SEO : qualification différée"));
    await collectionTick(new Date(), operationsShutdown.signal).catch(() => log("✗ opérations SEO : collecte différée, nouvel essai au prochain passage"));
    await tickWordPressPublications().catch(() => log("✗ opérations SEO : suivi WordPress différé"));
    if (Date.now() - lastOperationsReview >= 15 * 60_000) {
      lastOperationsReview = Date.now();
      await runReleaseCheckupsTick().catch(() => log("✗ opérations SEO : suivi des mises en ligne différé"));
      await runEvidenceRefresh().catch(() => log("✗ opérations SEO : actualisation des preuves différée"));
      await runOutcomeMeasurements().catch(() => log("✗ opérations SEO : mesure des effets différée"));
      const deployments = await watchSiteDeployments().catch(() => null);
      if (deployments?.errors.length) log(`✗ opérations SEO : ${deployments.errors.length} contrôle(s) de déploiement incomplet(s)`);
    }
  } finally {
    operationsBusy = false;
  }
}

async function heartbeatTick() {
  try {
    await prisma.systemHeartbeat.create({
      data: {
        source: "worker",
        status: "ONLINE",
        message: JSON.stringify({
          uptimeSec: Math.floor(process.uptime()),
          memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
          lastTickAt: new Date().toISOString(),
        }),
      },
    });
    const cut = new Date(Date.now() - 24 * 3600 * 1000);
    await prisma.systemHeartbeat.deleteMany({
      where: { source: "worker", receivedAt: { lt: cut } },
    });
  } catch {
    // non-bloquant
  }
}

async function main() {
  await heartbeatTick();
  const count = await prisma.account.count({ where: { enabled: true } });
  log(`Mission Control worker — ${count} compte(s) actif(s), sondage toutes les ${intervalMs / 1000}s`);

  await reconcileWatchers();
  await poll();
  void youtubeTick();
  void orphansCheck().then(() => rankTick());
  void metricsTick();
  void retentionTick();
  void fieldRetentionTick();
  void seoTick();
  void auditScheduleTick().then(() => auditRunTick());
  void auditReevaluateTick();
  void seoAlertsTick();
  void seoPageProbeTick();
  void seoIndexationAlertsTick();
  void seoIndexationInspectionsTick();
  void seoReportsTick();
  void autopilotTick();
  void blogNewsTick();
  void blogApiTick();
  void supervisorTick();
  void prFollowTick();
  void centreAutoTick();
  void staleExecutionsTick();
  void chatTick();
  void autopilotCycleTick();
  void ctrCurvesTick();
  void competitorPagesTick();
  void competitorHistoryTick();
  void visibilitySchedulesTick();
  void aiReferralsTick();
  void operationsTick();

  const timers = [
    setInterval(() => void crmAutomationsTick(), 15 * 60_000), // relances événementielles automatiques (rappels J-1, remerciements J+1)
    setInterval(() => void poll(), 10_000), // toutes les 10 s on regarde quels comptes sont « dus »
    setInterval(() => void reconcileWatchers(), 60_000),
    setInterval(() => void alertsTick(), 30_000),
    setInterval(() => void youtubeTick(), 5 * 60_000),
    setInterval(() => void rankTick(), 10 * 60_000), // positions DataForSEO : récupération et envoi, toutes les 10 min
    setInterval(() => void onDemandTick(), 60_000), // positions à la demande : lecture des résultats prêts, toutes les minutes tant qu'un relevé est en attente
    setInterval(() => void metricsTick(), 6 * 3_600_000), // métriques : au plus une fois par mois et par mot-clé (le contrôle est dans le calcul)
    setInterval(() => void retentionTick(), 24 * 3_600_000), // rétention des relevés : une fois par jour
    setInterval(() => void fieldRetentionTick(), 24 * 3_600_000), // rétention des mesures de terrain (vitesse réelle, robots) : une fois par jour
    setInterval(() => void seoTick(), 3_600_000), // imports SEO (Search Console, GA4) : toutes les heures
    setInterval(() => void purgeTick(), 60_000), // reprise des purges interrompues : toutes les minutes
    setInterval(() => void auditScheduleTick(), 5 * 60_000), // audits SEO : planification (mise en file des audits dus), toutes les 5 minutes
    setInterval(() => void auditRunTick(), 30_000), // audits SEO : exécution de la file (un audit à la fois), prise en charge sous 30 s
    setInterval(() => void auditReevaluateTick(), 15_000), // audits SEO : réévaluation des contrôles demandée par les routes, prise en charge sous 15 s
    setInterval(() => void seoAlertsTick(), 5 * 60_000), // alertes SEO : évaluation des règles, toutes les 5 minutes
    setInterval(() => void seoPageProbeTick(), 30 * 60_000), // sonde des pages SEO : accueil et pages cibles, toutes les 30 minutes
    setInterval(() => void seoIndexationInspectionsTick(), 3_600_000), // inspections Search Console de l'accueil et des pages importantes : mise en file des pages à revérifier (7 jours), toutes les heures
    setInterval(() => void seoIndexationAlertsTick(), 30 * 60_000), // alertes « page importante non indexée » : inspections déjà enregistrées, toutes les 30 minutes
    setInterval(() => void seoReportsTick(), 5 * 60_000), // rapports SEO : production et envoi des rapports échus, toutes les 5 minutes
    setInterval(() => void autopilotTick(), 15 * 60_000), // pilote SEO : analyses planifiées et recommandations confiées à Claude, toutes les 15 minutes
    setInterval(() => void blogNewsTick(), 6 * 3_600_000), // veille d'actualité pour les blogs, toutes les 6 heures
    setInterval(() => void blogApiTick(), 30 * 60_000), // blog des sites publiés par API (article toutes les 48 h), toutes les 30 minutes
    setInterval(() => void supervisorTick(), SUPERVISOR_PASS_INTERVAL_MS), // superviseur SEO : passage sur tous les sites, toutes les heures
    setInterval(() => void prFollowTick(), PR_FOLLOW_INTERVAL_MS), // superviseur SEO : suivi des pull requests, toutes les 10 minutes
    setInterval(() => void centreAutoTick(), CENTRE_AUTO_INTERVAL_MS), // centre de pilotage SEO : lancements automatiques et relances, toutes les 5 minutes
    setInterval(() => void staleExecutionsTick(), 5 * 60_000), // superviseur SEO : reprise des exécutions interrompues, toutes les 5 minutes
    setInterval(() => void chatTick(), 5 * 60_000), // chat superviseur : confirmations expirées et réponses interrompues refermées, toutes les 5 minutes
    setInterval(() => void autopilotCycleTick(), AUTOPILOT_CYCLE_INTERVAL_MS), // autopilote SEO : cycle complet, toutes les 2 minutes
    setInterval(() => void ctrCurvesTick(), 24 * 3_600_000), // courbes de clic : une fois par jour, seuls les sites sans courbe ou à courbe de plus de 7 jours sont recalculés
    setInterval(() => void competitorPagesTick(), 24 * 3_600_000), // veille des sitemaps concurrents : une fois par jour (seuls les concurrents échus sont lus)
    setInterval(() => void competitorHistoryTick(), 24 * 3_600_000), // historique concurrents (payant, plafonné) : une fois par jour, seulement si SEO_COMPETITOR_HISTORY_AUTO=1
    setInterval(() => void visibilitySchedulesTick(), 15 * 60_000), // visibilité IA : relevés planifiés échus, toutes les 15 minutes
    setInterval(() => void aiReferralsTick(), 24 * 3_600_000), // visites venues des assistants IA (Umami) : une fois par jour
    setInterval(() => void heartbeatTick(), 60_000), // battement de vie du worker : toutes les minutes
    setInterval(() => void operationsTick(), 60_000),
    setInterval(() => void pruneVideoSnapshots().catch(() => 0), 24 * 3_600_000),
    setInterval(
      () => void pruneOldEmails().then((n) => n && log(`🧹 ${n} ancien(s) email(s) archivé(s) purgé(s)`)),
      3_600_000,
    ),
  ];

  const shutdown = async (signal: string) => {
    log(`${signal} reçu — arrêt propre…`);
    operationsShutdown.abort();
    timers.forEach(clearInterval);
    await interruptRunningAudit().catch(() => {}); // un audit SEO en cours est marqué « interrompu » (sinon il resterait RUNNING jusqu'au seuil de 30 min)
    await Promise.allSettled([...watchers.values()].map((w) => w.stop()));
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

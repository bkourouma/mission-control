/**
 * Évaluation des contrôles d'un audit technique : assemble le moteur.
 *
 * Écriture ATOMIQUE : tout est d'abord calculé en mémoire, puis écrit en UNE SEULE transaction tableau
 * (`prisma.$transaction([...])`, jamais interactive). Pendant le calcul (long), les lectures voient donc toujours l'ancien jeu
 * complet de problèmes ; un échec ne laisse ni audit SUCCESS, ni problèmes partiels, ni perte des anciens problèmes.
 *
 * Étapes (finalizeAudit ; reevaluateAudit fait de même sans l'étape 1 ni le changement de statut) :
 *  0. Finish seulement : si l'audit n'est plus RUNNING (CANCELED, FAILED, déjà SUCCESS), on ne calcule ni n'écrit rien et on
 *     retourne sans erreur. Audit introuvable : erreur. Réévaluation : audit purgé refusé.
 *  1. LinkRank (finish seulement) : calculé en mémoire (scores par page), écrit dans la transaction finale.
 *  2. Contrôles effectifs du site (catalogue + surcharges SiteCheckOverride) et contrôles personnalisés actifs.
 *     Ces valeurs sont aussi superposées aux lignes de pages lues pendant l'évaluation (qui portent l'ancien LinkRank) : finalize
 *     et reevaluate jugent ainsi les mêmes nombres (un seul jeu de valeurs sert à l'évaluation et à l'écriture).
 *  3. Environnement global : faits du site, environnement HTTPS/sitemap/robots.txt, index des doublons, faits sur les
 *     liens (SQL groupé), quasi-doublons simhash et adresses Search Console absentes de l'audit (chargés seulement si leur
 *     contrôle est actif), mesures PageSpeed (rattachées à l'audit ou du jour de son démarrage, en UTC).
 *  4. Brouillons : pages par lots de 1 000 (cibles canonical/hreflang/redirections retrouvées par lot, contrôles de page ; les
 *     en-têtes de sécurité y sont agrégés pour les contrôles de site « security-* »),
 *     problèmes de site (faits non vides seulement), contrôles personnalisés. Un compteur d'exceptions de contrôle est
 *     créé par exécution ; UN avertissement récapitulatif est émis en fin d'évaluation.
 *  5. Totaux en mémoire (score.ts, totalsFromDrafts) : compteurs et score de santé.
 *  Entre chaque lot de pages, chaque grande requête de préparation et chaque paquet de brouillons, le calcul rend la main à la
 *  boucle d'événements (`yieldToEventLoop`) : il tourne dans le worker, à côté d'autres minuteurs, et ne doit pas les bloquer.
 *  6. Relecture de l'état puis transaction : deleteMany des AuditIssue, createMany par paquets, mises à jour de linkRank (finish), totaux ;
 *     finish ajoute { status SUCCESS, finishedAt } par un updateMany conditionnel `status: "RUNNING"`.
 *
 * Fenêtre résiduelle : une transaction tableau ne peut pas être annulée selon le résultat d'une de ses opérations. Le calcul
 * étant coupé par des cessions à la boucle d'événements (donc long en durée réelle), l'état est RELU juste avant la
 * transaction : finish, statut encore RUNNING (sinon on n'écrit rien et on retourne sans erreur) ; réévaluation, détail non
 * purgé (sinon même refus qu'au début). L'updateMany conditionnel `status: "RUNNING"` protège en plus le statut. Il ne reste
 * que l'intervalle entre cette relecture et l'exécution de la transaction : si l'audit passe à CANCELED/FAILED ou est purgé
 * dans cet intervalle, la transaction remplace quand même les problèmes et le LinkRank (le statut, lui, reste celui de
 * l'annulation). Fenêtre de quelques millisecondes, sans effet sur le statut.
 *
 * Ce que compte chaque compteur (errorCount, warningCount, noticeCount) : des OCCURRENCES, c'est-à-dire des lignes
 * AuditIssue par niveau effectif (comme Site Audit d'Ahrefs, qui compte les problèmes et non les pages ; hypothèse à
 * confirmer), problèmes de site et contrôles personnalisés inclus. Les contrôles informatifs n'écrivent aucune ligne.
 * Score de santé : part des pages explorées (non bloquées par robots.txt) sans problème de niveau ERROR ; les problèmes
 * de site (pageId nul) n'y entrent pas ; null sans page explorée.
 *
 * Concurrence : les appels sur le MÊME audit sont sérialisés dans le processus (file de promesses par auditId).
 * Un échec laisse l'audit tel quel (ni SUCCESS ni totaux) et l'erreur est relancée.
 * Mémoire : tous les brouillons du run restent en mémoire jusqu'à la transaction (voir le banc de volume).
 */
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  collectTargetUrls,
  createSecurityAggregator,
  duplicateCountsFor,
  iteratePageRows,
  loadDuplicateIndex,
  loadLinkFacts,
  loadNearDuplicateIndex,
  loadPageSpeedFacts,
  speedFor,
  loadSiteEnv,
  loadSiteFacts,
  loadTargets,
} from "./checks-logic-data";
import { createCheckErrorCounter } from "./checks-logic-errors";
import { loadGscUnseen } from "./checks-logic-gsc";
import { evaluatePageChecks, evaluateSiteChecks, loadEffectiveChecks } from "./checks-logic-registry";
import { structuredRowsFor } from "./checks-logic-structured";
import { EMPTY_LINK_FACTS, type GscUnseen, type IssueDraft, type NearDuplicateFact, type PageCheckEnv } from "./checks-logic-types";
import { STRUCTURED_ROW_LIMITS, type StructuredIssueRow } from "./structured-types";
import { customIssueDrafts, loadActiveCustomChecks } from "./custom-checks";
import { buildLinkRankOps, computeLinkRankValues, linkRankById, yieldToEventLoop } from "./linkrank";

export { yieldToEventLoop };
import { auditTotalsOp, totalsFromDrafts } from "./score";

/** Lignes AuditIssue par appel createMany (5 colonnes liées par ligne : bien sous la limite de variables SQLite). */
const WRITE_BATCH = 1000;
const PAGE_BATCH = 1000;
/** Lignes AuditStructuredIssue par appel createMany (8 colonnes liées par ligne). */
const STRUCTURED_WRITE_BATCH = 500;

/** Durées (ms) des étapes de la dernière exécution terminée, plus le nombre de problèmes écrits : pour le banc de volume. */
export type RunTimings = Record<string, number>;
let lastTimings: RunTimings = {};
export const getLastRunTimings = (): RunTimings => ({ ...lastTimings });

async function loadAudit(auditId: string) {
  const audit = await prisma.siteAudit.findUnique({
    where: { id: auditId },
    select: { id: true, siteId: true, status: true, startedAt: true, queuedAt: true, finishedAt: true, detailsPurgedAt: true },
  });
  if (!audit) throw new Error(`Audit introuvable : ${auditId}`);
  return audit;
}

/** Brouillon converti en ligne pour createMany. */
const toRow = (auditId: string, d: IssueDraft) => ({
  auditId,
  checkId: d.checkId,
  pageId: d.pageId,
  severity: d.severity,
  detail: d.detail ? JSON.stringify(d.detail) : null,
});

/** Jour AAAA-MM-JJ (UTC) des mesures PageSpeed : démarrage de l'audit, à défaut mise en file. */
const measureDay = (a: { startedAt: Date | null; queuedAt: Date }): string => (a.startedAt ?? a.queuedAt).toISOString().slice(0, 10);

const PURGED_MESSAGE = "Le détail de cet audit n'est plus conservé : il ne peut pas être réévalué.";

async function runEvaluation(auditId: string, opts: { finish: boolean }): Promise<void> {
  const timings: RunTimings = {};
  const lap = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round(performance.now() - t0);
    }
  };

  const audit = await loadAudit(auditId);
  if (!opts.finish && audit.detailsPurgedAt) throw new Error(PURGED_MESSAGE);
  // Finish : un audit qui n'est plus RUNNING n'est ni calculé ni modifié (retour propre, sans exception).
  if (opts.finish && audit.status !== "RUNNING") return;

  const linkRank = opts.finish ? await lap("linkRank", () => computeLinkRankValues(auditId)) : null;
  await yieldToEventLoop();
  const checks = await loadEffectiveChecks(audit.siteId);
  await yieldToEventLoop();
  const customChecks = await loadActiveCustomChecks(audit.siteId);
  await yieldToEventLoop();

  const env = await lap("environnement", async () => {
    const facts = await loadSiteFacts(auditId);
    await yieldToEventLoop();
    const siteEnv = await lap("env.site", () => loadSiteEnv(auditId, facts));
    await yieldToEventLoop();
    const duplicates = await lap("env.doublons", () => loadDuplicateIndex(auditId));
    await yieldToEventLoop();
    const linkFacts = await lap("env.liens", () => loadLinkFacts(auditId));
    await yieldToEventLoop();
    const speed = await loadPageSpeedFacts(audit.siteId, auditId, measureDay(audit));
    await yieldToEventLoop();
    // Données coûteuses : chargées seulement si le contrôle correspondant est actif (réglages par site).
    const nearCheck = checks.find((c) => c.id === "content-near-duplicate");
    const nearDuplicates: Map<number, NearDuplicateFact> | null =
      nearCheck?.enabled && !nearCheck.informational
        ? await lap("env.quasi-doublons", () => loadNearDuplicateIndex(auditId, { maxDistance: nearCheck.params.maxDistance ?? 3, minWords: nearCheck.params.minWords ?? 50 }))
        : null;
    await yieldToEventLoop();
    const gscCheck = checks.find((c) => c.id === "gsc-known-not-crawled");
    const crawlPartial = facts?.crawl?.limitReached === true || facts?.crawl?.stoppedByTimeBudget === true || facts?.crawl?.sitemapTruncated === true;
    const gscUnseen: GscUnseen | null =
      gscCheck?.enabled && !gscCheck.informational && facts && !crawlPartial ? await lap("env.search-console", () => loadGscUnseen(audit.siteId, auditId, audit.finishedAt ?? audit.startedAt ?? audit.queuedAt)) : null;
    return { facts, ...siteEnv, duplicates, linkFacts, speed, nearDuplicates, gscUnseen };
  });

  const rankById = linkRank ? linkRankById(linkRank) : null;
  const drafts: IssueDraft[] = [];
  const structuredRows: StructuredIssueRow[] = [];
  const blockedPageIds = new Set<number>();
  const errors = createCheckErrorCounter();
  // En-têtes de sécurité : agrégés au fil des pages (compteurs et 10 adresses par en-tête), évalués ensuite comme contrôles de site.
  const securityAgg = createSecurityAggregator();

  await lap("pages", async () => {
    for await (const pages of iteratePageRows(auditId, PAGE_BATCH)) {
      const targets = await loadTargets(auditId, collectTargetUrls(pages));
      for (const stored of pages) {
        // Finish : le LinkRank vient d'être calculé mais n'est écrit qu'à la transaction finale ; la ligne lue porte encore l'ancienne valeur
        // (nulle sur un audit neuf). On superpose donc EXACTEMENT les valeurs qui seront écrites, sinon `linkrank-very-low` ne se
        // déclencherait qu'à la réévaluation, qui relit le LinkRank enregistré.
        const rank = rankById?.get(stored.id);
        const page = rank === undefined ? stored : { ...stored, linkRank: rank };
        if (page.blockedByRobots) blockedPageIds.add(page.id);
        securityAgg.add(page);
        const pageEnv: PageCheckEnv = {
          site: env.site,
          links: env.linkFacts.get(page.id) ?? EMPTY_LINK_FACTS,
          targets,
          duplicates: duplicateCountsFor(page, env.duplicates),
          speed: speedFor(env.speed, page.url) ?? null,
          nearDuplicate: env.nearDuplicates?.get(page.id) ?? null,
        };
        for (const d of evaluatePageChecks(page, pageEnv, checks, undefined, errors)) drafts.push(d);
        // Données structurées : lignes détaillées de l'onglet « Données structurées » (mêmes contrôles effectifs, plafonnées par audit).
        const remaining = STRUCTURED_ROW_LIMITS.perAudit - structuredRows.length;
        if (remaining > 0) for (const r of structuredRowsFor(page, checks, remaining)) structuredRows.push(r);
      }
      await yieldToEventLoop();
    }
  });

  await yieldToEventLoop();
  if (env.facts) {
    for (const d of evaluateSiteChecks(env.facts, { site: env.site, stats: env.stats, now: new Date(), gscUnseen: env.gscUnseen, security: securityAgg.result() }, checks, undefined, errors)) drafts.push(d);
  }
  await lap("personnalises", async () => {
    for (const custom of customChecks) {
      for await (const batch of customIssueDrafts(auditId, custom)) {
        for (const d of batch) drafts.push(d);
        await yieldToEventLoop();
      }
    }
  });
  // Un seul avertissement récapitulatif par audit pour les contrôles qui ont levé une exception.
  errors.warnIfAny(auditId);

  const totals = await lap("totaux", async () => {
    const pagesCounted = await prisma.auditPage.count({ where: { auditId, blockedByRobots: false } });
    return totalsFromDrafts(drafts, pagesCounted, blockedPageIds);
  });

  // Préparation des opérations d'écriture, par paquets, en rendant la main entre deux (rien n'est encore exécuté).
  const ops: Prisma.PrismaPromise<unknown>[] = [];
  ops.push(prisma.auditIssue.deleteMany({ where: { auditId } }));
  for (let i = 0; i < drafts.length; i += WRITE_BATCH) {
    ops.push(prisma.auditIssue.createMany({ data: drafts.slice(i, i + WRITE_BATCH).map((d) => toRow(auditId, d)) }));
    await yieldToEventLoop();
  }
  // Constats de données structurées : remplacés avec les problèmes, dans la même transaction.
  ops.push(prisma.auditStructuredIssue.deleteMany({ where: { auditId } }));
  for (let i = 0; i < structuredRows.length; i += STRUCTURED_WRITE_BATCH) {
    ops.push(prisma.auditStructuredIssue.createMany({ data: structuredRows.slice(i, i + STRUCTURED_WRITE_BATCH).map((r) => ({ auditId, ...r })) }));
    await yieldToEventLoop();
  }
  if (linkRank) for (const op of await buildLinkRankOps(linkRank)) ops.push(op);
  ops.push(auditTotalsOp(auditId, totals, opts.finish ? { status: "SUCCESS", finishedAt: new Date() } : undefined));
  await yieldToEventLoop();

  // Écriture atomique : une transaction tableau (suppression, création par paquets, LinkRank, totaux, statut).
  let skipped = false;
  await lap("transaction", async () => {
    // Relecture JUSTE avant la transaction (le calcul a duré et cédé la main plusieurs fois) : voir « Fenêtre résiduelle ».
    const current = await loadAudit(auditId);
    if (opts.finish) {
      if (current.status !== "RUNNING") {
        skipped = true;
        return;
      }
    } else if (current.detailsPurgedAt) {
      throw new Error(PURGED_MESSAGE);
    }
    await prisma.$transaction(ops);
  });
  if (skipped) return;
  timings.problemes = drafts.length;
  lastTimings = timings;
}

/** File de promesses par audit : un seul calcul à la fois sur un même audit, la file est nettoyée à la fin. */
const queues = new Map<string, Promise<unknown>>();

function serialize(auditId: string, job: () => Promise<void>): Promise<void> {
  const previous = queues.get(auditId) ?? Promise.resolve();
  const run = previous.then(job, job);
  const tail = run.catch(() => undefined);
  queues.set(auditId, tail);
  void tail.then(() => {
    if (queues.get(auditId) === tail) queues.delete(auditId);
  });
  return run;
}

/**
 * Fin d'audit : LinkRank, évaluation de tous les contrôles, écriture atomique des AuditIssue, compteurs, score de santé,
 * puis statut SUCCESS et finishedAt (seulement si l'audit est encore RUNNING ; sinon retour sans rien faire, sans erreur).
 * Idempotent : relancée, elle remplace les problèmes précédents.
 */
export function finalizeAudit(auditId: string): Promise<void> {
  return serialize(auditId, () => runEvaluation(auditId, { finish: true }));
}

/**
 * Réévaluation après changement d'un contrôle (activation, niveau, contrôle personnalisé) : mêmes étapes sans LinkRank,
 * statut et finishedAt inchangés. Refusée pour un audit dont le détail est purgé.
 */
export function reevaluateAudit(auditId: string): Promise<void> {
  return serialize(auditId, () => runEvaluation(auditId, { finish: false }));
}

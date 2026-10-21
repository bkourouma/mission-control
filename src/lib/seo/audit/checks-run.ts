/**
 * Évaluation des contrôles d'un audit technique (chantier « seo-audit », lot 2) : assemble le moteur.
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
 *  3. Environnement global : faits du site, environnement HTTPS/sitemap/robots.txt, index des doublons, faits sur les
 *     liens (SQL groupé), mesures PageSpeed (rattachées à l'audit ou du jour de son démarrage, en UTC).
 *  4. Brouillons : pages par lots de 1 000 (cibles canonical/hreflang/redirections retrouvées par lot, contrôles de page),
 *     problèmes de site (faits non vides seulement), contrôles personnalisés. Un compteur d'exceptions de contrôle est
 *     créé par exécution ; UN avertissement récapitulatif est émis en fin d'évaluation.
 *  5. Totaux en mémoire (score.ts, totalsFromDrafts) : compteurs et score de santé.
 *  6. Transaction : deleteMany des AuditIssue, createMany par paquets, mises à jour de linkRank (finish), totaux ;
 *     finish ajoute { status SUCCESS, finishedAt } par un updateMany conditionnel `status: "RUNNING"`.
 *
 * Fenêtre résiduelle : une transaction tableau ne peut pas être annulée selon le résultat d'une de ses opérations. Le
 * statut est donc vérifié AVANT le calcul, et l'updateMany conditionnel protège le statut (jamais écrasé) ; mais si l'audit
 * passe à CANCELED/FAILED entre cette vérification et la transaction, celle-ci remplace quand même les problèmes et le
 * LinkRank (le statut, lui, reste celui de l'annulation). Fenêtre étroite (la durée du calcul), sans effet sur le statut.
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
import {
  collectTargetUrls,
  duplicateCountsFor,
  iteratePageRows,
  loadDuplicateIndex,
  loadLinkFacts,
  loadPageSpeedFacts,
  speedFor,
  loadSiteEnv,
  loadSiteFacts,
  loadTargets,
} from "./checks-logic-data";
import { createCheckErrorCounter } from "./checks-logic-errors";
import { evaluatePageChecks, evaluateSiteChecks, loadEffectiveChecks } from "./checks-logic-registry";
import { EMPTY_LINK_FACTS, type IssueDraft, type PageCheckEnv } from "./checks-logic-types";
import { customIssueDrafts, loadActiveCustomChecks } from "./custom-checks";
import { buildLinkRankOps, computeLinkRankValues } from "./linkrank";
import { auditTotalsOp, totalsFromDrafts } from "./score";

/** Lignes AuditIssue par appel createMany (5 colonnes liées par ligne : bien sous la limite de variables SQLite). */
const WRITE_BATCH = 1000;
const PAGE_BATCH = 1000;

/** Durées (ms) des étapes de la dernière exécution terminée, plus le nombre de problèmes écrits : pour le banc de volume. */
export type RunTimings = Record<string, number>;
let lastTimings: RunTimings = {};
export const getLastRunTimings = (): RunTimings => ({ ...lastTimings });

async function loadAudit(auditId: string) {
  const audit = await prisma.siteAudit.findUnique({
    where: { id: auditId },
    select: { id: true, siteId: true, status: true, startedAt: true, queuedAt: true, detailsPurgedAt: true },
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
  if (!opts.finish && audit.detailsPurgedAt) {
    throw new Error("Le détail de cet audit n'est plus conservé : il ne peut pas être réévalué.");
  }
  // Finish : un audit qui n'est plus RUNNING n'est ni calculé ni modifié (retour propre, sans exception).
  if (opts.finish && audit.status !== "RUNNING") return;

  const linkRank = opts.finish ? await lap("linkRank", () => computeLinkRankValues(auditId)) : null;
  const checks = await loadEffectiveChecks(audit.siteId);
  const customChecks = await loadActiveCustomChecks(audit.siteId);

  const env = await lap("environnement", async () => {
    const facts = await loadSiteFacts(auditId);
    const siteEnv = await loadSiteEnv(auditId, facts);
    const duplicates = await loadDuplicateIndex(auditId);
    const linkFacts = await loadLinkFacts(auditId);
    const speed = await loadPageSpeedFacts(audit.siteId, auditId, measureDay(audit));
    return { facts, ...siteEnv, duplicates, linkFacts, speed };
  });

  const drafts: IssueDraft[] = [];
  const blockedPageIds = new Set<number>();
  const errors = createCheckErrorCounter();

  await lap("pages", async () => {
    for await (const pages of iteratePageRows(auditId, PAGE_BATCH)) {
      const targets = await loadTargets(auditId, collectTargetUrls(pages));
      for (const page of pages) {
        if (page.blockedByRobots) blockedPageIds.add(page.id);
        const pageEnv: PageCheckEnv = {
          site: env.site,
          links: env.linkFacts.get(page.id) ?? EMPTY_LINK_FACTS,
          targets,
          duplicates: duplicateCountsFor(page, env.duplicates),
          speed: speedFor(env.speed, page.url) ?? null,
        };
        for (const d of evaluatePageChecks(page, pageEnv, checks, undefined, errors)) drafts.push(d);
      }
    }
  });

  if (env.facts) {
    for (const d of evaluateSiteChecks(env.facts, { site: env.site, stats: env.stats, now: new Date() }, checks, undefined, errors)) drafts.push(d);
  }
  await lap("personnalises", async () => {
    for (const custom of customChecks) for await (const batch of customIssueDrafts(auditId, custom)) for (const d of batch) drafts.push(d);
  });
  // Un seul avertissement récapitulatif par audit pour les contrôles qui ont levé une exception.
  errors.warnIfAny(auditId);

  const totals = await lap("totaux", async () => {
    const pagesCounted = await prisma.auditPage.count({ where: { auditId, blockedByRobots: false } });
    return totalsFromDrafts(drafts, pagesCounted, blockedPageIds);
  });

  // Écriture atomique : une transaction tableau (suppression, création par paquets, LinkRank, totaux, statut).
  await lap("transaction", async () => {
    const ops = [];
    ops.push(prisma.auditIssue.deleteMany({ where: { auditId } }));
    for (let i = 0; i < drafts.length; i += WRITE_BATCH) {
      ops.push(prisma.auditIssue.createMany({ data: drafts.slice(i, i + WRITE_BATCH).map((d) => toRow(auditId, d)) }));
    }
    if (linkRank) for (const op of await buildLinkRankOps(linkRank)) ops.push(op);
    ops.push(auditTotalsOp(auditId, totals, opts.finish ? { status: "SUCCESS", finishedAt: new Date() } : undefined));
    await prisma.$transaction(ops);
  });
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

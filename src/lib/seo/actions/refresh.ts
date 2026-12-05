/**
 * Actualisation des idées du plan d'actions SEO (F9).
 *
 * Cycle de vie d'une idée :
 *  - NEW : créée par un générateur ; chaque actualisation la met à jour (titre, justification, priorité, page, mot-clé, type,
 *    source, date de dernière vue) tant qu'elle reste NEW ;
 *  - TASKED : transformée en tâche ; elle n'est ni recréée, ni rouverte, ni modifiée (seule la date de dernière vue avance) ;
 *  - DISMISSED : écartée par l'utilisateur ; même traitement, une idée écartée n'est jamais reproposée.
 *
 * Idées obsolètes : une idée NEW que plus aucun générateur ne produit est supprimée, mais SEULEMENT si tous les générateurs
 * ont réussi. Si l'un d'eux a échoué, rien n'est supprimé (ses idées ne sont pas produites, ce n'est pas une preuve qu'elles
 * sont obsolètes). Les idées TASKED et DISMISSED ne sont jamais supprimées. Une NEW exclue seulement par le plafond reste en base.
 *
 * Fréquence : au plus une actualisation par site toutes les 6 heures (`refreshIdeasIfStale`, appelée à l'ouverture de l'écran,
 * et `refreshIdeasTick` pour un passage de fond). Plafond : 200 candidates par site (priorité décroissante, puis ordre
 * d'arrivée) ; sur une clé en double, la première (la plus prioritaire) gagne.
 *
 * Erreurs : `refreshIdeas` LÈVE une exception en cas de problème (site inconnu : 404, échec de la transaction), pour que la route
 * « actualiser » réponde par une erreur ; `refreshIdeasIfStale` et `refreshIdeasTick`, appelées à l'ouverture d'un écran ou en
 * tâche de fond, ne lèvent JAMAIS (l'erreur est journalisée sans secret). Deux actualisations simultanées d'un même site avec les
 * générateurs par défaut partagent la même exécution (verrou `running`), que l'appel vienne de la route ou de la lecture paresseuse.
 *
 * Score d'opportunité : chaque actualisation calcule `SeoIdea.opportunityScore` (voir `opportunity.ts`) pour les idées créées ou
 * modifiées, et corrige celui des idées inchangées dont le score a changé ou n'existait pas. Les objectifs métier et la courbe de
 * CTR du site sont lus une seule fois par actualisation. La priorité haute / moyenne / basse n'est pas touchée.
 *
 * L'écriture se fait en une seule transaction et est idempotente : avec les mêmes données, seule la date de dernière vue
 * change ; la date de mise à jour d'une ligne ne bouge que si une valeur change réellement.
 */
import type { SeoIdea } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { generateAuditIdeas } from "@/lib/seo/actions/generators-audit";
import { generateIndexationIdeas } from "@/lib/seo/actions/generators-indexation";
import { generateUxIdeas, generateWritingIdeas } from "@/lib/seo/actions/generators-content";
import { generateSearchIdeas } from "@/lib/seo/actions/generators-search";
import { computeOpportunity, ruleOfDedupKey, type OpportunityContext } from "@/lib/seo/actions/opportunity";
import { loadOpportunityContext } from "@/lib/seo/actions/opportunity-context";
import {
  candidateKey,
  capCandidates,
  cleanRationale,
  cleanTitle,
  type IdeaCandidate,
  type IdeaGenerator,
} from "@/lib/seo/actions/idea-candidate";
import { IDEA_PRIORITIES, IDEA_SOURCES, IDEA_TYPES, parseIdeaRationale, type IdeaRationale } from "@/lib/seo/actions/types";

export interface RefreshSummary {
  created: number;
  updated: number;
  removed: number;
  /** Identifiants des générateurs qui ont levé une exception. */
  failedGenerators: string[];
  /** Vrai quand rien n'a été fait (site archivé, ou actualisation impossible). */
  skipped: boolean;
}

export type GeneratorId = "audit" | "search" | "ux" | "writing" | "indexation";

export interface NamedGenerator {
  id: GeneratorId;
  run: IdeaGenerator;
}

export const DEFAULT_GENERATORS: NamedGenerator[] = [
  { id: "audit", run: generateAuditIdeas },
  { id: "search", run: generateSearchIdeas },
  { id: "ux", run: generateUxIdeas },
  { id: "writing", run: generateWritingIdeas },
  { id: "indexation", run: generateIndexationIdeas },
];

/** Nombre maximal de candidates retenues par site et par actualisation. */
export const MAX_CANDIDATES_PER_SITE = 200;

/** Âge au-delà duquel les idées d'un site sont recalculées. */
export const REFRESH_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const DELETE_CHUNK = 500;
const TRANSACTION_TIMEOUT_MS = 30_000;

function skippedSummary(): RefreshSummary {
  return { created: 0, updated: 0, removed: 0, failedGenerators: [], skipped: true };
}

/** Candidate utilisable : type, source et priorité connus, titre non vide. Renvoie la candidate nettoyée ou null. */
export function sanitizeCandidate(raw: unknown): IdeaCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Partial<IdeaCandidate>;
  if (typeof c.type !== "string" || !(IDEA_TYPES as readonly string[]).includes(c.type)) return null;
  if (typeof c.source !== "string" || !(IDEA_SOURCES as readonly string[]).includes(c.source)) return null;
  if (typeof c.priority !== "string" || !(IDEA_PRIORITIES as readonly string[]).includes(c.priority)) return null;
  if (typeof c.rule !== "string" || c.rule.trim() === "" || typeof c.subject !== "string" || c.subject.trim() === "") return null;
  if (typeof c.title !== "string") return null;
  const title = cleanTitle(c.title);
  if (title === "") return null;
  const rationale = c.rationale && typeof c.rationale === "object" && !Array.isArray(c.rationale) ? cleanRationale(c.rationale) : {};
  return {
    type: c.type,
    source: c.source,
    rule: c.rule,
    subject: c.subject,
    page: typeof c.page === "string" && c.page !== "" ? c.page : null,
    keyword: typeof c.keyword === "string" && c.keyword !== "" ? c.keyword : null,
    title,
    rationale,
    priority: c.priority,
  };
}

/** Justification en JSON à clés triées : deux justifications égales donnent le même texte. */
function serializeRationale(r: IdeaRationale): string {
  return JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
}

function sameContent(row: SeoIdea, c: IdeaCandidate, rationale: string): boolean {
  return (
    row.title === c.title &&
    row.rationale === rationale &&
    row.priority === c.priority &&
    row.page === c.page &&
    row.keyword === c.keyword &&
    row.type === c.type &&
    row.source === c.source
  );
}

const SCORE_EPSILON = 1e-6;

function sameScore(a: number | null, b: number | null): boolean {
  return a === null || b === null ? a === b : Math.abs(a - b) < SCORE_EPSILON;
}

/** Score d'une idée : justification fraîche pour une idée encore « NEW », justification enregistrée sinon. */
function scoreOf(rule: string | null, page: string | null, rationale: IdeaRationale, ctx: OpportunityContext): number | null {
  return computeOpportunity({ rule, page, rationale }, ctx).score;
}

/** Lance les générateurs un par un ; l'échec de l'un n'empêche pas les autres. */
async function collectCandidates(
  siteId: string,
  now: Date,
  generators: readonly NamedGenerator[],
): Promise<{ list: IdeaCandidate[]; failed: string[] }> {
  const list: IdeaCandidate[] = [];
  const failed: string[] = [];
  for (const g of generators) {
    try {
      const out = await g.run(siteId, now);
      if (!Array.isArray(out)) throw new Error("Réponse invalide.");
      for (const raw of out) {
        const c = sanitizeCandidate(raw);
        if (c) list.push(c);
      }
    } catch {
      failed.push(g.id);
    }
  }
  return { list, failed };
}

/** Candidates retenues : priorité décroissante, une seule par clé (la première gagne), au plus MAX_CANDIDATES_PER_SITE. */
export function selectCandidates(siteId: string, list: readonly IdeaCandidate[]): { key: string; c: IdeaCandidate }[] {
  const seen = new Set<string>();
  const out: { key: string; c: IdeaCandidate }[] = [];
  for (const c of capCandidates(list, list.length)) {
    const key = candidateKey(siteId, c);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, c });
  }
  return out.slice(0, MAX_CANDIDATES_PER_SITE);
}

export interface RefreshIfStaleResult {
  ran: boolean;
  summary?: RefreshSummary;
}

const lastRefreshAt = new Map<string, number>();
const inflight = new Map<string, Promise<RefreshIfStaleResult>>();
/** Actualisations en cours (générateurs par défaut) : un second appel sur le même site attend la même exécution. */
const running = new Map<string, Promise<RefreshSummary>>();

/** Vide le cache mémoire et les verrous (tests uniquement). */
export function resetRefreshCacheForTests(): void {
  lastRefreshAt.clear();
  inflight.clear();
  running.clear();
}

/**
 * Actualise les idées d'un site (voir l'en-tête). Lève une exception en cas d'échec. Avec les générateurs par défaut, un appel
 * simultané sur le même site partage l'exécution en cours.
 */
export function refreshIdeas(
  siteId: string,
  now: Date = new Date(),
  generators: readonly NamedGenerator[] = DEFAULT_GENERATORS,
): Promise<RefreshSummary> {
  if (generators !== DEFAULT_GENERATORS) return refreshIdeasOnce(siteId, now, generators);
  const existing = running.get(siteId);
  if (existing) return existing;
  const p = refreshIdeasOnce(siteId, now, generators).finally(() => {
    running.delete(siteId);
  });
  running.set(siteId, p);
  return p;
}

async function refreshIdeasOnce(siteId: string, now: Date, generators: readonly NamedGenerator[]): Promise<RefreshSummary> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (site.archivedAt) return skippedSummary();

  const { list, failed } = await collectCandidates(siteId, now, generators);
  const selected = selectCandidates(siteId, list);
  // Toute clé produite, même écartée par le plafond, protège l'idée existante de la suppression.
  const producedKeys = new Set(list.map((c) => candidateKey(siteId, c)));
  const opportunityCtx = await loadOpportunityContext(siteId);

  const summary = await prisma.$transaction(
    async (tx): Promise<RefreshSummary> => {
      const rows = await tx.seoIdea.findMany({ where: { siteId } });
      const byKey = new Map(rows.map((r) => [r.dedupKey, r]));
      let created = 0;
      let updated = 0;
      let removed = 0;

      for (const { key, c } of selected) {
        const rationale = serializeRationale(c.rationale);
        const row = byKey.get(key);
        const freshScore = scoreOf(c.rule, c.page, c.rationale, opportunityCtx);
        if (!row) {
          await tx.seoIdea.create({
            data: {
              siteId,
              dedupKey: key,
              type: c.type,
              source: c.source,
              page: c.page,
              keyword: c.keyword,
              title: c.title,
              rationale,
              priority: c.priority,
              opportunityScore: freshScore,
              status: "NEW",
              createdAt: now,
              lastSeenAt: now,
            },
          });
          created++;
        } else if (row.status === "NEW" && !sameContent(row, c, rationale)) {
          await tx.seoIdea.update({
            where: { id: row.id },
            data: {
              type: c.type,
              source: c.source,
              page: c.page,
              keyword: c.keyword,
              title: c.title,
              rationale,
              priority: c.priority,
              opportunityScore: freshScore,
              lastSeenAt: now,
            },
          });
          updated++;
        } else {
          // Idée inchangée, ou transformée / écartée : la date de dernière vue avance et le score est corrigé s'il a changé
          // (la date de mise à jour est conservée).
          const score =
            row.status === "NEW"
              ? freshScore
              : scoreOf(ruleOfDedupKey(row.dedupKey), row.page, parseIdeaRationale(row.rationale), opportunityCtx);
          const data: { lastSeenAt?: Date; opportunityScore?: number | null } = {};
          if (row.lastSeenAt.getTime() !== now.getTime()) data.lastSeenAt = now;
          if (!sameScore(row.opportunityScore, score)) data.opportunityScore = score;
          if (Object.keys(data).length > 0) await tx.seoIdea.update({ where: { id: row.id }, data: { ...data, updatedAt: row.updatedAt } });
        }
      }

      if (failed.length === 0) {
        const obsolete = rows
          .filter((r) => r.status === "NEW" && !r.dedupKey.startsWith("news:") && !producedKeys.has(r.dedupKey))
          .map((r) => r.id);
        for (let i = 0; i < obsolete.length; i += DELETE_CHUNK) {
          const res = await tx.seoIdea.deleteMany({
            where: {
              siteId,
              status: "NEW",
              dedupKey: { not: { startsWith: "news:" } },
              id: { in: obsolete.slice(i, i + DELETE_CHUNK) },
            },
          });
          removed += res.count;
        }
      }
      return { created, updated, removed, failedGenerators: failed, skipped: false };
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_TIMEOUT_MS },
  );

  lastRefreshAt.set(siteId, now.getTime());
  return summary;
}

/** Instant de la dernière actualisation connue : cache mémoire, sinon dernière date de vue en base ; null s'il n'y en a aucune. */
async function lastRefreshOf(siteId: string): Promise<number | null> {
  const cached = lastRefreshAt.get(siteId);
  if (cached !== undefined) return cached;
  const agg = await prisma.seoIdea.aggregate({ where: { siteId }, _max: { lastSeenAt: true } });
  return agg._max.lastSeenAt ? agg._max.lastSeenAt.getTime() : null;
}

/**
 * Actualise les idées d'un site si la dernière actualisation date de plus de `maxAgeMs`. Deux appels simultanés sur le même
 * site partagent la même exécution. Ne lève JAMAIS d'exception : elle est appelée à l'ouverture d'un écran.
 */
export function refreshIdeasIfStale(
  siteId: string,
  now: Date = new Date(),
  maxAgeMs: number = REFRESH_MAX_AGE_MS,
): Promise<RefreshIfStaleResult> {
  const pending = inflight.get(siteId);
  if (pending) return pending;
  const p = (async (): Promise<RefreshIfStaleResult> => {
    try {
      const last = await lastRefreshOf(siteId);
      if (last !== null && now.getTime() - last <= maxAgeMs) return { ran: false };
      const summary = await refreshIdeas(siteId, now);
      return { ran: !summary.skipped, summary };
    } catch (err) {
      console.error(`[seo-ideas] Actualisation impossible pour le site ${siteId} (${err instanceof Error ? err.name : "erreur inconnue"}).`);
      return { ran: false, summary: skippedSummary() };
    }
  })().finally(() => {
    inflight.delete(siteId);
  });
  inflight.set(siteId, p);
  return p;
}

/** Passage de fond : actualise, un site à la fois, les sites non archivés dont les idées sont périmées. Renvoie le nombre de sites actualisés. */
export async function refreshIdeasTick(now: Date = new Date()): Promise<number> {
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true }, orderBy: { id: "asc" } });
  let refreshed = 0;
  for (const s of sites) {
    const res = await refreshIdeasIfStale(s.id, now);
    if (res.ran) refreshed++;
  }
  return refreshed;
}

import { prisma } from "@/lib/db";
import { enqueueAudit } from "@/lib/seo/audit/job-queue";
import type { EnqueueResult } from "@/lib/seo/audit/job-types";
import { COLLECTEURS, type CollectResult, type CollectSite, type Collector } from "./collecteurs";
import { fingerprintOf } from "./empreinte";
import { finishPass, listPasses, startPass } from "./journal";
import { TransitionRefusee } from "./statuts";
import { resolveRecommendation, StatutModifieEntreTemps, upsertRecommendation } from "./store";
import type { PassTrigger, RecommendationCandidate, RecommendationSource, RunSupervisorPassOptions, SupervisorPassResult } from "./types";
import { SUPERVISOR_MAX_NEW_PER_SITE_PASS } from "./types";

/**
 * Passage du superviseur (voir « Passage horaire » dans docs/ARCHITECTURE.md). Pour chaque site non archivé (table `Site`, avec ou sans
 * Umami), les collecteurs LISENT les sources déjà en base et déposent leurs constats dans la boîte de réception par `upsertRecommendation`
 * (empreinte). Aucun appel réseau, aucun service payant, aucune IA : seuls les collecteurs injectés peuvent changer cela dans les tests.
 * Un passage ne lance jamais d'exécution : il propose, l'utilisateur approuve.
 *
 * Détection de changement : un passage automatique ne relit une source que si ses données ont changé depuis le début du dernier passage
 * terminé SANS erreur ni plafond atteint ; un passage à la demande (`MANUAL`) ou sur événement (`EVENT`) relit tout.
 *
 * Résolution automatique : une recommandation `PROPOSED` dont la situation a disparu de sa source passe en `RESOLVED` (transition officielle
 * `resolveRecommendation`, sans `decidedAt`). Seules les sources RÉELLEMENT relues (`unchanged` faux) comptent : une source inchangée,
 * en échec (exception du collecteur), ou non relue (passage limité par `since`) ne résout rien. Une recommandation approuvée, en cours,
 * rejetée ou déjà terminée n'est jamais touchée. Si le problème revient, `upsertRecommendation` rouvre la recommandation `RESOLVED` en
 * `PROPOSED`. Le résultat liste les situations disparues (`vanished`) et compte celles réellement résolues (`resolved`) ; une course
 * (`StatutModifieEntreTemps`, `TransitionRefusee`) est ignorée : la recommandation a été décidée entre-temps.
 */

/**
 * Un passage non terminé depuis plus longtemps que ce délai est considéré comme abandonné (processus arrêté). Aucune colonne de battement
 * n'existe sur SeoSupervisorPass : le délai est donc large (45 min) pour ne pas déclarer abandonné un gros passage encore actif.
 */
export const PASS_STALE_AFTER_MS = 45 * 60_000;

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const FINGERPRINT_CHUNK = 500;

// ── Types ────────────────────────────────────────────────────

/** Dépendances injectables (tests : aucun appel externe). */
export interface PassDeps {
  /** Les collecteurs ; ceux de `collecteurs/index.ts` par défaut. */
  collectors?: readonly Collector[];
  /** Mise en file d'un audit technique ; la file d'audit existante par défaut (refuse déjà un audit en file ou en cours). */
  enqueueAudit?: (siteId: string, trigger: "SCHEDULED" | "MANUAL") => Promise<EnqueueResult>;
}

export interface RunPassOptions extends RunSupervisorPassOptions {
  /** Met en file un audit technique pour chaque site inspecté (sans doublon : un site qui a déjà un audit en file ou en cours est laissé). */
  relaunchAudits?: boolean;
  deps?: PassDeps;
}

/** Une recommandation `PROPOSED` dont la situation n'apparaît plus dans sa source. */
export interface VanishedRecommendation {
  id: string;
  siteId: string;
  source: RecommendationSource;
  title: string;
}

export interface PassResult extends SupervisorPassResult {
  /** Audits mis en file par `relaunchAudits`. */
  auditsQueued: number;
  /** Sources relues / non relues faute de changement. */
  sourcesRead: number;
  sourcesUnchanged: number;
  /** Nouvelles recommandations écartées par le plafond par site (reprises au passage suivant). */
  capped: number;
  /** Recommandations `PROPOSED` dont la situation a disparu de leur source (relevées avant la résolution, voir l'en-tête du fichier). */
  vanished: VanishedRecommendation[];
  /** Parmi elles, celles effectivement passées en `RESOLVED` (les autres ont été décidées entre-temps). */
  resolved: number;
}

export class PassageDejaEnCours extends Error {
  /** `passId` est nul quand le passage concurrent est en train de s'ouvrir (pas encore d'identifiant). */
  constructor(readonly passId: string | null) {
    super("Un passage est déjà en cours.");
    this.name = "PassageDejaEnCours";
  }
}

// ── Passage en cours ─────────────────────────────────────────

/**
 * Passage de ce processus encore actif (garde locale, en plus de la lecture en base). `RESERVED` : réservé de façon synchrone, avant le premier
 * `await`, le temps d'ouvrir le passage (deux démarrages simultanés dans ce processus ne passent donc pas tous les deux).
 * Limite : entre processus (worker et serveur web), seul `findRunningPass` fait foi et une petite fenêtre subsiste entre sa lecture et
 * l'écriture du passage ; l'enjeu est faible (deux passages se contentent de déposer les mêmes recommandations, dédoublonnées par empreinte).
 */
const RESERVED = "";
let activePassId: string | null = null;

/** Le passage non terminé (finishedAt nul) commencé il y a moins de `PASS_STALE_AFTER_MS`, ou null. */
export async function findRunningPass(now: Date = new Date()): Promise<{ id: string; startedAt: Date } | null> {
  return prisma.seoSupervisorPass.findFirst({
    where: { finishedAt: null, startedAt: { gt: new Date(now.getTime() - PASS_STALE_AFTER_MS) } },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, startedAt: true },
  });
}

/**
 * Début du dernier passage COMPLET terminé, à condition qu'il soit sans erreur ni plafond atteint ; null (tout relire) pour un passage à la
 * demande, sur événement, ou si aucun passage complet n'existe. Un passage partiel (limité à quelques sites par `siteIds`) ne sert JAMAIS de référence :
 * les autres sites n'y ont pas été relus. Aucune colonne ne marque un passage partiel ; il se reconnaît à `sitesChecked` inférieur au nombre
 * de sites non archivés d'aujourd'hui (cas ambigu, par exemple un site créé depuis : il est traité comme partiel, donc tout est relu, ce qui est sûr).
 */
async function sinceFor(trigger: PassTrigger, currentPassId: string): Promise<Date | null> {
  if (trigger === "MANUAL" || trigger === "EVENT") return null;
  const total = await prisma.site.count({ where: { archivedAt: null } });
  const previous = (await listPasses(10)).find((p) => p.id !== currentPassId && p.finishedAt !== null && p.sitesChecked >= total);
  if (!previous || previous.errors.length > 0) return null;
  return previous.startedAt;
}

// ── Traitement d'un site ─────────────────────────────────────

interface SiteOutcome {
  created: number;
  updated: number;
  capped: number;
  sourcesRead: number;
  sourcesUnchanged: number;
  vanished: VanishedRecommendation[];
  resolved: number;
  errors: string[];
}

async function existingFingerprints(siteId: string, fingerprints: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < fingerprints.length; i += FINGERPRINT_CHUNK) {
    const rows = await prisma.seoRecommendation.findMany({
      where: { siteId, fingerprint: { in: fingerprints.slice(i, i + FINGERPRINT_CHUNK) } },
      select: { fingerprint: true },
    });
    for (const r of rows) found.add(r.fingerprint);
  }
  return found;
}

/** Recommandations PROPOSED de la source qui ne figurent plus parmi les situations observées. */
async function findVanished(siteId: string, source: RecommendationSource, current: ReadonlySet<string>): Promise<VanishedRecommendation[]> {
  if (source === "SUPERVISOR" || source === "AGENT") return [];
  const rows = await prisma.seoRecommendation.findMany({
    where: { siteId, source, status: "PROPOSED" },
    select: { id: true, siteId: true, fingerprint: true, title: true },
  });
  return rows.filter((r) => !current.has(r.fingerprint)).map((r) => ({ id: r.id, siteId: r.siteId, source, title: r.title }));
}

async function processSite(site: CollectSite, collectors: readonly Collector[], since: Date | null, now: Date): Promise<SiteOutcome> {
  const out: SiteOutcome = { created: 0, updated: 0, capped: 0, sourcesRead: 0, sourcesUnchanged: 0, vanished: [], resolved: 0, errors: [] };

  // 1. Lecture : chaque collecteur est isolé (l'échec d'une source n'empêche ni les autres sources ni les autres sites).
  const results: CollectResult[] = [];
  for (const collect of collectors) {
    try {
      results.push(await collect({ site, now, since }));
    } catch (err) {
      out.errors.push(`${site.domain} : ${(err as Error).message}`);
    }
  }

  // 2. Candidates à déposer, dédoublonnées par empreinte (même source et même clé).
  const entries: { candidate: RecommendationCandidate; fingerprint: string }[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    if (result.unchanged) {
      out.sourcesUnchanged += 1;
      continue;
    }
    out.sourcesRead += 1;
    const current = new Set<string>();
    for (const candidate of result.candidates) {
      const fingerprint = fingerprintOf({ siteId: site.id, source: candidate.source, key: candidate.key });
      current.add(fingerprint);
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      entries.push({ candidate: { ...candidate, siteId: site.id }, fingerprint });
    }
    try {
      out.vanished.push(...(await findVanished(site.id, result.source, current)));
    } catch (err) {
      out.errors.push(`${site.domain} : situations disparues de la source ${result.source} non relevées (${(err as Error).message})`);
    }
  }

  // 3. Plafond : les recommandations déjà connues sont toujours rafraîchies ; les nouvelles sont limitées, les plus prioritaires d'abord.
  const known = await existingFingerprints(site.id, entries.map((e) => e.fingerprint));
  const fresh = entries
    .filter((e) => !known.has(e.fingerprint))
    .sort((a, b) => (PRIORITY_RANK[a.candidate.priority ?? "MEDIUM"] ?? 1) - (PRIORITY_RANK[b.candidate.priority ?? "MEDIUM"] ?? 1));
  const allowedNew = new Set(fresh.slice(0, SUPERVISOR_MAX_NEW_PER_SITE_PASS).map((e) => e.fingerprint));
  out.capped = Math.max(0, fresh.length - SUPERVISOR_MAX_NEW_PER_SITE_PASS);
  if (out.capped > 0) {
    out.errors.push(`${site.domain} : plafond de ${SUPERVISOR_MAX_NEW_PER_SITE_PASS} nouvelles recommandations atteint, ${out.capped} reprise(s) au prochain passage.`);
  }

  // 4. Dépôt.
  for (const entry of entries) {
    if (!known.has(entry.fingerprint) && !allowedNew.has(entry.fingerprint)) continue;
    const { created } = await upsertRecommendation(entry.candidate, now);
    if (created) out.created += 1;
    else out.updated += 1;
  }

  // 5. Résolution : uniquement les situations disparues d'une source relue avec succès (`vanished` n'en contient pas d'autres).
  for (const v of out.vanished) {
    try {
      await resolveRecommendation(v.id, now);
      out.resolved += 1;
    } catch (err) {
      if (err instanceof StatutModifieEntreTemps || err instanceof TransitionRefusee) continue;
      out.errors.push(`${site.domain} : « ${v.title} » non résolue (${(err as Error).message})`);
    }
  }
  return out;
}

async function loadSites(siteIds: readonly string[] | undefined): Promise<CollectSite[]> {
  if (siteIds && siteIds.length === 0) return [];
  const rows = await prisma.site.findMany({
    where: { archivedAt: null, ...(siteIds ? { id: { in: [...siteIds] } } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, domain: true, umamiWebsiteId: true, wordpressConnection: { select: { id: true } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, domain: r.domain, umamiWebsiteId: r.umamiWebsiteId, hasWordPress: r.wordpressConnection !== null }));
}

// ── Passage ──────────────────────────────────────────────────

const emptyResult = (passId: string | null, trigger: PassTrigger): PassResult => ({
  passId,
  trigger,
  sitesChecked: 0,
  newRecommendations: 0,
  updatedRecommendations: 0,
  errors: [],
  auditsQueued: 0,
  sourcesRead: 0,
  sourcesUnchanged: 0,
  capped: 0,
  vanished: [],
  resolved: 0,
});

async function executePass(passId: string, trigger: PassTrigger, opts: RunPassOptions, now: Date): Promise<PassResult> {
  const result = emptyResult(passId, trigger);
  const collectors = opts.deps?.collectors ?? COLLECTEURS;
  const enqueue = opts.deps?.enqueueAudit ?? ((siteId, t) => enqueueAudit(siteId, t, new Date()));
  try {
    const since = await sinceFor(trigger, passId);
    const sites = await loadSites(opts.siteIds);
    for (const site of sites) {
      result.sitesChecked += 1;
      try {
        const outcome = await processSite(site, collectors, since, now);
        result.newRecommendations += outcome.created;
        result.updatedRecommendations += outcome.updated;
        result.capped += outcome.capped;
        result.sourcesRead += outcome.sourcesRead;
        result.sourcesUnchanged += outcome.sourcesUnchanged;
        result.vanished.push(...outcome.vanished);
        result.resolved += outcome.resolved;
        result.errors.push(...outcome.errors);
      } catch (err) {
        result.errors.push(`${site.domain} : ${(err as Error).message}`);
      }
      if (opts.relaunchAudits) {
        try {
          const queued = await enqueue(site.id, trigger === "MANUAL" ? "MANUAL" : "SCHEDULED");
          if (queued.ok) result.auditsQueued += 1;
          else if (queued.status !== 409) result.errors.push(`${site.domain} : audit non lancé (${queued.message})`);
        } catch (err) {
          result.errors.push(`${site.domain} : audit non lancé (${(err as Error).message})`);
        }
      }
    }
  } catch (err) {
    result.errors.push(`Passage interrompu : ${(err as Error).message}`);
  } finally {
    try {
      await finishPass(passId, result, new Date());
    } catch (err) {
      result.errors.push(`Passage non clos : ${(err as Error).message}`);
    }
    if (activePassId === passId) activePassId = null;
  }
  return result;
}

/**
 * Ouvre un passage (SeoSupervisorPass) et renvoie son identifiant tout de suite ; le passage s'exécute en arrière-plan (`done` ne rejette jamais).
 * Lève `PassageDejaEnCours` si un autre passage est en cours.
 */
export async function startSupervisorPass(opts: RunPassOptions = {}): Promise<{ passId: string; done: Promise<PassResult> }> {
  const now = opts.now ?? new Date();
  if (activePassId !== null) throw new PassageDejaEnCours(activePassId === RESERVED ? null : activePassId);
  activePassId = RESERVED; // réservation synchrone : aucun `await` avant
  const trigger = opts.trigger ?? "AUTO";
  let pass;
  try {
    const running = await findRunningPass(now);
    if (running) throw new PassageDejaEnCours(running.id);
    pass = await startPass(trigger, now);
  } catch (err) {
    activePassId = null;
    throw err;
  }
  activePassId = pass.id;
  return { passId: pass.id, done: executePass(pass.id, trigger, opts, now) };
}

/**
 * Passage complet, attendu jusqu'à sa fin (tick horaire du worker). Si un passage est déjà en cours, ne fait rien : `passId` est nul.
 */
export async function runSupervisorPass(opts: RunPassOptions = {}): Promise<PassResult> {
  try {
    const { done } = await startSupervisorPass(opts);
    return await done;
  } catch (err) {
    if (err instanceof PassageDejaEnCours) return emptyResult(null, opts.trigger ?? "AUTO");
    throw err;
  }
}

import { z } from "zod";
import { createRun, readReport } from "@/lib/claude-runs";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { SiteInfo } from "@/lib/analytics";
import { allRecommendations, recommendationIssue, type SeoRecommendation, type SeoReport } from "@/lib/seo";
import type { AutopilotDto, RunDto } from "@/lib/types";
import { isAutopilotCycleEnabled } from "@/lib/seo/autopilote/config";
import { recordEvent } from "@/lib/seo/autopilote/journal";
import { listEffectivePolicies } from "@/lib/seo/autopilote/politique";
import type { EffectiveAutopilotPolicy } from "@/lib/seo/autopilote/types";
import { keywordSiteKey } from "@/lib/seo/site-keywords";

/**
 * Pilote automatique SEO : pour les sites activés, une analyse est lancée à intervalle régulier, puis ses
 * meilleures recommandations sont confiées à Claude (issue → branche `claude/*` → pull request).
 * Rien n'est jamais fusionné ni poussé sur la branche principale : les PR attendent la relecture de l'utilisateur.
 * Pour un site géré par l'autopilote (interrupteur actif, politique active avec analyse hebdomadaire), l'analyse complète est lancée
 * à l'intervalle de la politique, même sans réglage propre au pilote, et ses recommandations passent par le superviseur : le pilote
 * ne crée alors plus d'issue lui-même. Les autres sites gardent le fonctionnement décrit ci-dessus.
 * Plafonds : délai entre analyses, issues par analyse, PR ouvertes sur le dépôt, dépense du mois.
 */

export const AUTOPILOT_DEFAULTS = { enabled: false, intervalDays: 3, maxPerAnalysis: 3, maxOpenPrs: 5, monthlyBudgetUsd: 15 } as const;
/** Quand le dépôt n'a pas encore rapporté son nombre de PR ouvertes : PR de Claude créées depuis ce délai. */
const OPEN_PR_FALLBACK_DAYS = 14;
const DAY_MS = 86_400_000;
/** Analyses lancées au plus par passage pour les sites gérés par l'autopilote (tous sites confondus). */
export const MAX_MANAGED_LAUNCHES_PER_TICK = 1;

export const autopilotInputSchema = z.object({
  enabled: z.boolean().optional(),
  intervalDays: z.number().int().min(1).max(90).optional(),
  maxPerAnalysis: z.number().int().min(0).max(10).optional(),
  maxOpenPrs: z.number().int().min(1).max(30).optional(),
  monthlyBudgetUsd: z.number().min(1).max(500).optional(),
});
export type AutopilotInput = z.infer<typeof autopilotInputSchema>;

// ─────────────────────────────────────────────────────────────
// Logique pure
// ─────────────────────────────────────────────────────────────

/** Une analyse est due si aucune n'a été lancée, ou si la dernière date de `intervalDays` jours ou plus. */
export function isDue(lastRunAt: Date | null, intervalDays: number, now: number): boolean {
  return !lastRunAt || now - lastRunAt.getTime() >= intervalDays * DAY_MS;
}

/** Début (UTC) du mois de `now` : la dépense du mois se compte à partir de là. */
export function monthStart(now: number): Date {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;
const EFFORT_RANK = { small: 0, medium: 1, large: 2 } as const;

/** Consignes ajoutées à toute issue confiée sans relecture préalable du texte. */
export const AUTOPILOT_GUARDRAILS = [
  "Garde-fous (issue confiée automatiquement) :",
  "- Ne modifiez ni prix, tarifs, coordonnées, mentions légales, conditions ni pages juridiques.",
  "- Ne touchez jamais aux fichiers protégés : pages légales, prix et paiement, formulaires, routes serveur, base de données, secrets, configuration de déploiement, dépendances, règles éditoriales et leurs sources. Une proposition de modification (PR) qui en modifie un reste en attente d'une validation humaine.",
  "- N'inventez aucun fait : n'affirmez que ce qui figure dans les sources du site (fonctions, prix, chiffres, clients, témoignages, adresse, diplômes, résultats). Si une information manque, n'écrivez pas de supposition : indiquez-la dans la description de la PR sous un titre « À confirmer ».",
  "- Restez dans le périmètre de la recommandation, sans refonte ni changement de dépendances.",
  "- La PR sera examinée par un agent vérificateur indépendant, puis fusionnée et mise en ligne automatiquement si elle est validée : décrivez clairement ce qui change et pourquoi.",
].join("\n");

/** L'issue qui sera ouverte pour une recommandation (texte de « Confier à Claude » + garde-fous). */
export function autopilotIssue(rec: SeoRecommendation, ctx: { domain: string; auditUrl: string | null; date: string }): { title: string; body: string } {
  const issue = recommendationIssue(rec, ctx);
  return { title: issue.title, body: `${issue.body}\n\n${AUTOPILOT_GUARDRAILS}`.slice(0, 10_000) };
}

/**
 * Les recommandations à confier : priorité haute puis moyenne (la basse attend), effort modéré (un gros chantier se confie à la main),
 * les plus petites d'abord, sans celles qui ont déjà été confiées. Au plus `limit`.
 */
export function pickRecommendations(report: SeoReport, opts: { limit: number; alreadyTitles: Set<string>; domain: string; auditUrl: string | null; date: string }): { rec: SeoRecommendation; title: string; body: string }[] {
  const seen = new Set([...opts.alreadyTitles].map((t) => t.trim().toLowerCase()));
  const candidates = allRecommendations(report)
    .filter((r) => r.priority !== "low" && r.effort !== "large" && r.title.trim())
    .map((rec, order) => ({ rec, order }))
    .sort((a, b) => PRIORITY_RANK[a.rec.priority] - PRIORITY_RANK[b.rec.priority] || EFFORT_RANK[a.rec.effort ?? "medium"] - EFFORT_RANK[b.rec.effort ?? "medium"] || a.order - b.order);
  const out: { rec: SeoRecommendation; title: string; body: string }[] = [];
  for (const { rec } of candidates) {
    if (out.length >= opts.limit) break;
    const issue = autopilotIssue(rec, opts);
    const key = issue.title.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ rec, ...issue });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Réglages d'un site
// ─────────────────────────────────────────────────────────────

/** Dépense automatique du mois pour un site : ses analyses et les issues qui en viennent. */
async function siteSpend(siteId: string, now: number): Promise<number> {
  const since = monthStart(now);
  const audits = await prisma.claudeRun.findMany({ where: { kind: "SEO_AUDIT", siteId, auto: true, createdAt: { gte: since } }, select: { id: true, costUsd: true } });
  const issues = audits.length ? await prisma.claudeRun.findMany({ where: { auto: true, auditId: { in: audits.map((a) => a.id) }, createdAt: { gte: since } }, select: { costUsd: true } }) : [];
  return [...audits, ...issues].reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
}

export async function getAutopilot(siteId: string, now = Date.now()): Promise<AutopilotDto> {
  const [row, repo, spent] = await Promise.all([
    prisma.seoAutopilot.findUnique({ where: { siteId } }),
    prisma.projectRepo.findFirst({ where: { siteId }, select: { fullName: true } }),
    siteSpend(siteId, now),
  ]);
  const cfg = row ?? { ...AUTOPILOT_DEFAULTS, lastRunAt: null, lastNote: null };
  return {
    enabled: cfg.enabled,
    intervalDays: cfg.intervalDays,
    maxPerAnalysis: cfg.maxPerAnalysis,
    maxOpenPrs: cfg.maxOpenPrs,
    monthlyBudgetUsd: cfg.monthlyBudgetUsd,
    lastRunAt: cfg.lastRunAt?.toISOString() ?? null,
    nextRunAt: cfg.enabled ? new Date(cfg.lastRunAt ? cfg.lastRunAt.getTime() + cfg.intervalDays * DAY_MS : now).toISOString() : null,
    due: cfg.enabled && isDue(cfg.lastRunAt, cfg.intervalDays, now),
    lastNote: cfg.lastNote,
    spentThisMonthUsd: Math.round(spent * 100) / 100,
    repo: repo?.fullName ?? null,
  };
}

/** Enregistre les réglages. On n'active que si le site a un dépôt (sinon il n'y aurait personne à qui confier les PR). */
export async function saveAutopilot(site: Pick<SiteInfo, "id" | "domain">, input: AutopilotInput, now = Date.now()): Promise<AutopilotDto> {
  const existing = await prisma.seoAutopilot.findUnique({ where: { siteId: site.id } });
  if (input.enabled && !existing?.enabled) {
    const repo = await prisma.projectRepo.findFirst({ where: { siteId: site.id }, select: { id: true } });
    if (!repo) throw new HttpError(400, "Relie d'abord ce site au dépôt qui contient son code : sans lui, Claude n'aurait aucune proposition de modification (PR) à ouvrir.");
  }
  const data = { ...input, siteDomain: site.domain };
  await prisma.seoAutopilot.upsert({
    where: { siteId: site.id },
    create: { siteId: site.id, ...AUTOPILOT_DEFAULTS, ...data, lastNote: input.enabled ? "Activé : la 1re analyse démarre dans les minutes qui suivent." : null },
    update: { ...data, ...(input.enabled === true && !existing?.enabled ? { lastNote: "Activé : la prochaine analyse démarre dans les minutes qui suivent." } : {}), ...(input.enabled === false ? { lastNote: "En pause." } : {}) },
  });
  return getAutopilot(site.id, now);
}

// ─────────────────────────────────────────────────────────────
// Passage du worker
// ─────────────────────────────────────────────────────────────

export interface TickDeps {
  /**
   * Facultatif : les sites connus d'Umami (null si Umami n'est pas relié). Absent, la source est la table `Site` seule ;
   * fourni, il est fusionné avec elle (voir `eligibleSites`).
   */
  sites?: () => Promise<SiteInfo[] | null>;
  /** Lance une analyse SEO du site (le dossier est préparé par `createAudit`). */
  launchAudit: (site: SiteInfo) => Promise<RunDto>;
  /** Adresse publique d'une analyse dans le dashboard. */
  runUrl: (runId: string) => string;
  now?: number;
  /** Facultatif : interrupteur du cycle de l'autopilote (défaut : variable d'environnement). */
  autonomyEnabled?: () => boolean;
  /** Facultatif : politiques effectives par site (défaut : lecture en base). */
  listPolicies?: () => Promise<EffectiveAutopilotPolicy[]>;
}

/** Un site géré par l'autopilote : sa politique effective et le site de la table `Site`. */
interface ManagedSite {
  policy: EffectiveAutopilotPolicy;
  site: SiteInfo & { tableId: string };
}

/** Ce que le pilote sait de l'autopilote pour ce passage. */
interface ManagedState {
  /** Sites dont l'analyse hebdomadaire est lancée par l'autopilote (politique active ET analyse hebdomadaire permise), par clé de réglage. */
  launch: Map<string, ManagedSite>;
  /** Sites dont les recommandations passent par le superviseur (politique active, `weeklyAnalysis` ou non) : le pilote n'y crée jamais d'issue. */
  supervised: Set<string>;
  /** Interrupteur actif mais politiques illisibles : échec fermé, aucune issue n'est créée pendant ce passage (on retentera au suivant). */
  unreadable: boolean;
}

/**
 * Les sites gérés par l'autopilote, indexés par clé de réglage (`keywordSiteKey`). Interrupteur coupé : rien n'est géré (fonctionnement
 * d'avant). Interrupteur actif mais lecture impossible : `unreadable`, pour ne jamais créer d'issue en doublon du superviseur.
 */
async function managedSites(deps: TickDeps): Promise<ManagedState> {
  const out: ManagedState = { launch: new Map(), supervised: new Set(), unreadable: false };
  if (!(deps.autonomyEnabled ?? isAutopilotCycleEnabled)()) return out;
  try {
    const policies = await (deps.listPolicies ?? listEffectivePolicies)();
    const active = policies.filter((p) => p.active);
    if (!active.length) return out;
    const rows = await prisma.site.findMany({ where: { archivedAt: null, id: { in: active.map((p) => p.siteId) } }, select: { id: true, name: true, domain: true, umamiWebsiteId: true } });
    const byTableId = new Map(rows.map((r) => [r.id, r]));
    for (const policy of active) {
      const r = byTableId.get(policy.siteId);
      if (!r) continue;
      const key = keywordSiteKey(r);
      out.supervised.add(key);
      if (policy.weeklyAnalysis) out.launch.set(key, { policy, site: { id: key, name: r.name, domain: r.domain, tableId: r.id } });
    }
  } catch {
    return { launch: new Map(), supervised: new Set(), unreadable: true };
  }
  return out;
}

export interface TickResult {
  launched: string[];
  delegated: number;
  notes: string[];
}

/** Compte les PR ouvertes du dépôt : le chiffre rapporté par OpenClaw, sinon les PR récentes de Claude. */
async function openPrCount(repo: { fullName: string; openPrs: number | null }, now: number): Promise<number> {
  if (repo.openPrs !== null) return repo.openPrs;
  return prisma.claudeRun.count({ where: { kind: "ISSUE", auto: true, repo: repo.fullName, prUrl: { not: null }, createdAt: { gte: new Date(now - OPEN_PR_FALLBACK_DAYS * DAY_MS) } } });
}

/** Confie les recommandations des analyses automatiques terminées (une seule fois par analyse). */
async function delegateFinished(deps: TickDeps, now: number, result: TickResult, state: ManagedState): Promise<void> {
  if (state.unreadable) {
    result.notes.push("politique de l'autopilote illisible : aucune issue créée ce passage, nouvelle tentative au suivant.");
    return;
  }
  const audits = await prisma.claudeRun.findMany({ where: { kind: "SEO_AUDIT", auto: true, status: "SUCCESS", autoDelegatedAt: null, NOT: { report: null } }, orderBy: { createdAt: "asc" }, take: 10 });
  for (const audit of audits) {
    const done = async (note: string) => {
      result.notes.push(`${audit.siteDomain ?? audit.siteId} : ${note}`);
      await prisma.claudeRun.update({ where: { id: audit.id }, data: { autoDelegatedAt: new Date(now) } });
      if (audit.siteId) await prisma.seoAutopilot.updateMany({ where: { siteId: audit.siteId }, data: { lastNote: note } });
    };
    const cfg = audit.siteId ? await prisma.seoAutopilot.findUnique({ where: { siteId: audit.siteId } }) : null;
    const report = readReport(audit.report);
    if (!audit.siteId || !report) {
      await done("analyse terminée, rapport illisible : rien n'a été confié.");
      continue;
    }
    // Site géré par l'autopilote : les recommandations du rapport passent par le superviseur, le pilote ne crée aucune issue.
    if (state.supervised.has(audit.siteId)) {
      await done("analyse terminée : les recommandations du rapport sont remises au superviseur (approbation automatique selon votre politique).");
      continue;
    }
    if (!cfg) {
      await done("analyse terminée, rapport illisible : rien n'a été confié.");
      continue;
    }
    if (!cfg.enabled) {
      await done("pilote en pause : rapport seulement, rien n'a été confié.");
      continue;
    }
    if (cfg.maxPerAnalysis === 0) {
      await done("analyse terminée (mode rapport seulement).");
      continue;
    }
    const repo = await prisma.projectRepo.findFirst({ where: { siteId: audit.siteId }, select: { fullName: true, projectId: true, openPrs: true } });
    if (!repo) {
      await done("aucun dépôt relié : rapport seulement.");
      continue;
    }
    if ((await siteSpend(audit.siteId, now)) >= cfg.monthlyBudgetUsd) {
      await done(`budget du mois atteint (${cfg.monthlyBudgetUsd} $) : rien n'a été confié.`);
      continue;
    }
    const open = await openPrCount(repo, now);
    const slots = Math.min(cfg.maxPerAnalysis, cfg.maxOpenPrs - open);
    if (slots <= 0) {
      await done(`${open} proposition(s) de modification (PR) déjà ouverte(s) sur ${repo.fullName} (plafond ${cfg.maxOpenPrs}) : fusionne ou ferme-en pour que Claude en ouvre de nouvelles.`);
      continue;
    }
    const day = (audit.finishedAt ?? audit.createdAt).toISOString().slice(0, 10);
    const previous = await prisma.claudeRun.findMany({ where: { kind: "ISSUE", repo: repo.fullName, title: { startsWith: "SEO : " } }, select: { title: true } });
    const picks = pickRecommendations(report, { limit: slots, alreadyTitles: new Set(previous.map((p) => p.title)), domain: audit.siteDomain ?? cfg.siteDomain, auditUrl: deps.runUrl(audit.id), date: day });
    let created = 0;
    for (const p of picks) {
      try {
        const run = await createRun(repo.projectId, { repo: repo.fullName, title: p.title, body: p.body });
        await prisma.claudeRun.update({ where: { id: run.id }, data: { auto: true, auditId: audit.id } });
        created++;
      } catch (err) {
        result.notes.push(`${audit.siteDomain} : « ${p.title} » non confiée (${(err as Error).message})`);
      }
    }
    result.delegated += created;
    await done(created ? `${created} recommandation(s) confiée(s) à Claude (propositions de modification (PR) ouvertes sur ${repo.fullName}).` : "aucune nouvelle recommandation à confier (déjà confiées, priorité basse ou gros chantiers).");
  }
}

/**
 * Les sites éligibles au pilote, indexés par identifiant de réglage.
 * Identifiant retenu : `SiteInfo.id` reste celui de `SeoAutopilot.siteId`, `ProjectRepo.siteId` et `ClaudeRun.siteId`, c'est-à-dire
 * `Site.umamiWebsiteId` quand il existe, sinon `Site.id` (UUID du site du module).
 * - Les sites d'Umami (si `deps.sites` est fourni et répond) sont gardés tels quels, avec leur nom et leur domaine.
 * - La table `Site` n'ajoute que les sites que la liste Umami ne contient pas (donc ceux sans Umami).
 * - DÉCISION : un site ARCHIVÉ dans la table `Site` est exclu même s'il figure encore dans Umami (l'archivage vaut arrêt du suivi).
 * `umamiListed` : vrai seulement si une liste Umami a réellement été obtenue ; sans elle (absente, null, erreur), l'absence d'un site
 * ne prouve rien et le réglage est sauté sans note.
 */
async function eligibleSites(deps: TickDeps): Promise<{ byId: Map<string, SiteInfo>; archived: Set<string>; umamiListed: boolean }> {
  const byId = new Map<string, SiteInfo>();
  let umami: SiteInfo[] | null = null;
  try {
    umami = deps.sites ? await deps.sites() : null;
  } catch {
    umami = null;
  }
  for (const s of umami ?? []) byId.set(s.id, s);
  const archived = new Set<string>();
  const rows = await prisma.site.findMany({ select: { id: true, name: true, domain: true, umamiWebsiteId: true, archivedAt: true } });
  for (const r of rows) {
    const id = r.umamiWebsiteId ?? r.id;
    if (r.archivedAt) {
      archived.add(id);
      byId.delete(id);
    } else if (!byId.has(id)) byId.set(id, { id, name: r.name, domain: r.domain });
  }
  return { byId, archived, umamiListed: umami !== null };
}

/** Journalise le lancement d'une analyse hebdomadaire d'un site géré (ne lève jamais). */
async function journalLaunch(m: ManagedSite): Promise<void> {
  await recordEvent({ siteId: m.site.tableId, type: "ANALYSIS_LAUNCHED", message: `Analyse complète hebdomadaire lancée pour ${m.site.domain}.` });
}

/**
 * Lance les analyses dues : celles des sites activés (budget, dépôt et analyse déjà en cours vérifiés), puis celles des sites gérés
 * par l'autopilote qui n'ont aucune ligne de réglage (intervalle et budget de la politique).
 */
async function launchDue(deps: TickDeps, now: number, result: TickResult, state: ManagedState): Promise<void> {
  const managed = state.launch;
  const rows = await prisma.seoAutopilot.findMany();
  const enabled = rows.filter((r) => r.enabled);
  const known = new Set(rows.map((r) => r.siteId));
  // Une ligne en pause (enabled = false) est un arrêt volontaire : le chemin autopilote ne la contourne pas.
  const withoutRow = [...managed.entries()].filter(([key]) => !known.has(key));
  if (!enabled.length && !withoutRow.length) return;
  const { byId, archived, umamiListed } = await eligibleSites(deps);
  // Au plus UNE analyse lancée par passage pour l'ensemble des sites gérés par l'autopilote : à la mise en service, tous les sites sont dus
  // en même temps ; les autres partent aux passages suivants plutôt que de déclencher plusieurs analyses payantes d'un coup.
  let managedLaunches = 0;
  for (const cfg of enabled) {
    if (!isDue(cfg.lastRunAt, cfg.intervalDays, now)) continue;
    if (managed.has(cfg.siteId) && managedLaunches >= MAX_MANAGED_LAUNCHES_PER_TICK) continue;
    const note = async (text: string, ranAt = false) => {
      result.notes.push(`${cfg.siteDomain} : ${text}`);
      await prisma.seoAutopilot.update({ where: { siteId: cfg.siteId }, data: { lastNote: text, ...(ranAt ? { lastRunAt: new Date(now) } : {}) } });
    };
    const site = byId.get(cfg.siteId);
    if (!site) {
      if (archived.has(cfg.siteId)) await note("site archivé : analyse non lancée.");
      else if (umamiListed) await note("site introuvable (supprimé ou absent d'Umami) : analyse non lancée.");
      // Sans liste Umami, un site absent de la table Site n'est peut-être qu'un site Umami non lisible pour l'instant : on saute sans rien noter.
      continue;
    }
    if (!(await prisma.projectRepo.findFirst({ where: { siteId: cfg.siteId }, select: { id: true } }))) {
      await note("aucun dépôt relié à ce site : analyse non lancée.");
      continue;
    }
    if ((await siteSpend(cfg.siteId, now)) >= cfg.monthlyBudgetUsd) {
      await note(`budget du mois atteint (${cfg.monthlyBudgetUsd} $) : prochaine analyse le mois prochain ou après augmentation du budget.`);
      continue;
    }
    try {
      const run = await deps.launchAudit(site);
      await prisma.claudeRun.update({ where: { id: run.id }, data: { auto: true } });
      result.launched.push(site.domain);
      await note("analyse lancée automatiquement.", true);
      const m = managed.get(cfg.siteId);
      if (m) {
        managedLaunches += 1;
        await journalLaunch(m);
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) await note("une analyse de ce site est déjà en cours : on attend sa fin.");
      else await note(`analyse non lancée (${(err as Error).message}).`);
    }
  }

  // Sites gérés sans aucune ligne de réglage : intervalle et budget viennent de la politique.
  for (const [key, m] of withoutRow) {
    if (managedLaunches >= MAX_MANAGED_LAUNCHES_PER_TICK) break;
    if (archived.has(key)) continue;
    const label = m.site.domain;
    const site = byId.get(key) ?? m.site;
    const last = await prisma.claudeRun.findFirst({ where: { kind: "SEO_AUDIT", siteId: key, auto: true }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!isDue(last?.createdAt ?? null, m.policy.weeklyAnalysisIntervalDays, now)) continue;
    if (!(await prisma.projectRepo.findFirst({ where: { siteId: key }, select: { id: true } }))) {
      result.notes.push(`${label} : aucun dépôt relié à ce site : analyse non lancée.`);
      continue;
    }
    if ((await siteSpend(key, now)) >= m.policy.siteMonthlyBudgetUsd) {
      result.notes.push(`${label} : budget du mois atteint (${m.policy.siteMonthlyBudgetUsd} $) : prochaine analyse le mois prochain ou après augmentation du budget.`);
      continue;
    }
    try {
      const run = await deps.launchAudit({ id: site.id, name: site.name, domain: site.domain });
      await prisma.claudeRun.update({ where: { id: run.id }, data: { auto: true } });
      result.launched.push(site.domain);
      result.notes.push(`${label} : analyse hebdomadaire lancée automatiquement.`);
      managedLaunches += 1;
      await journalLaunch(m);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) result.notes.push(`${label} : une analyse de ce site est déjà en cours : on attend sa fin.`);
      else result.notes.push(`${label} : analyse non lancée (${(err as Error).message}).`);
    }
  }
}

/** Un passage du pilote : confie d'abord les recommandations déjà prêtes, puis lance les analyses dues. */
export async function autopilotTick(deps: TickDeps): Promise<TickResult> {
  const now = deps.now ?? Date.now();
  const result: TickResult = { launched: [], delegated: 0, notes: [] };
  const managed = await managedSites(deps);
  await delegateFinished(deps, now, result, managed);
  await launchDue(deps, now, result, managed);
  return result;
}

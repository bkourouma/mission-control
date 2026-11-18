import type { AutopilotPolicy as PolicyRow, AutopilotSitePolicy as SiteRow } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { keywordSiteKey } from "../site-keywords";
import { maskAndClip } from "../superviseur/masque";
import {
  RECOMMENDATION_EFFORTS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
} from "../superviseur/types";
import { globalPolicyPatchSchema, keyPagesForeignHostError, sitePolicyPatchSchema, type GlobalPolicyPatch, type SitePolicyPatch } from "./schemas";
import {
  AUTH_MODES,
  AUTOPILOT_POLICY_DEFAULTS,
  DEFAULT_EDITORIAL_RULES_PATHS,
  protectedPatternForSource,
  DEFAULT_PROTECTED_PATHS,
  NEVER_AUTO_APPROVED_KINDS,
  NEVER_AUTO_APPROVED_SOURCES,
  type AutopilotGlobalPolicy,
  type AutopilotRule,
  type AutopilotSiteOverride,
  type EffectiveAutopilotPolicy,
  type ResolvedAuthMode,
} from "./types";

/**
 * Politique d'autonomie de l'autopilote : lecture et écriture des réglages globaux et par site, et fusion en politique effective.
 * `mergePolicy` est pure ; le reste lit ou écrit la base (jamais de réseau).
 */

const GLOBAL_ID = "default";
export const PAUSE_REASON_MAX_CHARS = 300;

export class PolitiqueInvalide extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolitiqueInvalide";
  }
}

type Actor = "USER" | "SYSTEM";

// ── Fusion (pure) ────────────────────────────────────────────

export function mergePolicy(
  global: AutopilotGlobalPolicy,
  site: AutopilotSiteOverride | null,
  ctx: { siteId: string; repoLinked: boolean },
): EffectiveAutopilotPolicy {
  const never = NEVER_AUTO_APPROVED_KINDS as readonly string[];
  const neverSources = NEVER_AUTO_APPROVED_SOURCES as readonly string[];
  const kinds = (site?.autoApproveKinds ?? global.autoApproveKinds).filter((k) => !never.includes(k));
  const paused = (site?.pausedAt ?? null) !== null;

  let inactiveReason: AutopilotRule | null = null;
  if (!global.enabled) inactiveReason = "KILL_SWITCH";
  else if (!(site?.enabled ?? true)) inactiveReason = "SITE_DISABLED";
  else if (!ctx.repoLinked) inactiveReason = "REPO_NOT_LINKED";
  const active = inactiveReason === null;

  const mergeAllowed = global.mergeEnabled && (site?.mergeEnabled ?? true);
  const mergeActive = active && mergeAllowed && !paused;
  let mergeInactiveReason: AutopilotRule | null = inactiveReason;
  if (mergeInactiveReason === null) {
    if (!mergeAllowed) mergeInactiveReason = "MERGE_DISABLED";
    else if (paused) mergeInactiveReason = "SITE_PAUSED";
  }

  return {
    siteId: ctx.siteId,
    repoLinked: ctx.repoLinked,
    active,
    inactiveReason,
    mergeActive,
    mergeInactiveReason,
    paused,
    pauseReason: site?.pauseReason ?? null,
    autoApproveKinds: [...new Set(kinds)],
    autoApproveSources: (site?.autoApproveSources ?? global.autoApproveSources).filter((s) => !neverSources.includes(s)),
    autoApprovePriorities: [...(site?.autoApprovePriorities ?? global.autoApprovePriorities)],
    autoApproveEfforts: [...(site?.autoApproveEfforts ?? global.autoApproveEfforts)],
    maxApprovalsPerDay: site?.maxApprovalsPerDay ?? global.maxApprovalsPerDay,
    maxOpenPrs: site?.maxOpenPrs ?? global.maxOpenPrs,
    maxMergesPerDay: site?.maxMergesPerDay ?? global.maxMergesPerDay,
    siteMonthlyBudgetUsd: site?.monthlyBudgetUsd ?? global.siteMonthlyBudgetUsd,
    weeklyAnalysis: site?.weeklyAnalysis ?? global.weeklyAnalysis,
    weeklyAnalysisIntervalDays: global.weeklyAnalysisIntervalDays,
    // Les fichiers de règles et de sources éditoriales du site (liste personnalisée comprise) sont toujours protégés.
    protectedPaths: [
      ...new Set([...DEFAULT_PROTECTED_PATHS, ...global.protectedPaths, ...(site?.protectedPaths ?? []), ...(site?.editorialRulesPaths ?? []).map(protectedPatternForSource)]),
    ],
    editorialRulesPaths: [...(site?.editorialRulesPaths ?? DEFAULT_EDITORIAL_RULES_PATHS)],
    keyPages: [...new Set(["/", ...(site?.keyPages ?? [])])],
    deployWorkflow: site?.deployWorkflow ?? null,
    deployTimeoutMinutes: global.deployTimeoutMinutes,
    postDeploySettleSeconds: global.postDeploySettleSeconds,
    eventMinIntervalMinutes: global.eventMinIntervalMinutes,
    global: {
      authMode: global.authMode,
      apiUntil: global.apiUntil,
      monthlyBudgetUsd: global.monthlyBudgetUsd,
      subscriptionMonthlyBudgetUsd: global.subscriptionMonthlyBudgetUsd,
    },
  };
}

// ── Lecture tolérante des colonnes JSON ──────────────────────

/** Liste d'une énumération lue en JSON ; `null` si le texte est illisible, n'est pas une liste ou contient une valeur inconnue. */
function readEnumList<T extends string>(raw: string | null | undefined, allowed: readonly T[]): T[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    if (!parsed.every((v) => typeof v === "string" && (allowed as readonly string[]).includes(v))) return null;
    return [...new Set(parsed as T[])];
  } catch {
    return null;
  }
}

/** Liste de textes lue en JSON ; `null` si illisible ou si un élément n'est pas un texte. */
function readStringList(raw: string | null | undefined): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string")) return null;
    return [...new Set(parsed as string[])];
  } catch {
    return null;
  }
}

const D = AUTOPILOT_POLICY_DEFAULTS;
const LEGACY_AUTO_APPROVE_SOURCES_DEFAULT = '["AUDIT","ALERT","IDEA","AGENT","SEARCH_CONSOLE","POSITIONS"]';

function toGlobal(row: PolicyRow): AutopilotGlobalPolicy {
  const rawSources =
    row.updatedBy === null && row.autoApproveSources === LEGACY_AUTO_APPROVE_SOURCES_DEFAULT
      ? null
      : row.autoApproveSources;
  return {
    enabled: row.enabled,
    mergeEnabled: row.mergeEnabled,
    autoApproveKinds: readEnumList(row.autoApproveKinds, RECOMMENDATION_KINDS) ?? [...D.autoApproveKinds],
    // Les sources jamais approuvées automatiquement (POSITIONS) sont retirées aussi de la lecture brute : le DEFAUT de la colonne en base
    // les contient encore, et l'écran de réglages ne doit pas les montrer comme approuvées.
    autoApproveSources: (readEnumList(rawSources, RECOMMENDATION_SOURCES) ?? [...D.autoApproveSources]).filter(
      (s) => !(NEVER_AUTO_APPROVED_SOURCES as readonly string[]).includes(s),
    ),
    autoApprovePriorities: readEnumList(row.autoApprovePriorities, RECOMMENDATION_PRIORITIES) ?? [...D.autoApprovePriorities],
    autoApproveEfforts: readEnumList(row.autoApproveEfforts, RECOMMENDATION_EFFORTS) ?? [...D.autoApproveEfforts],
    maxApprovalsPerDay: row.maxApprovalsPerDay,
    maxOpenPrs: row.maxOpenPrs,
    maxMergesPerDay: row.maxMergesPerDay,
    siteMonthlyBudgetUsd: row.siteMonthlyBudgetUsd,
    monthlyBudgetUsd: row.monthlyBudgetUsd,
    subscriptionMonthlyBudgetUsd: row.subscriptionMonthlyBudgetUsd,
    authMode: (AUTH_MODES as readonly string[]).includes(row.authMode) ? (row.authMode as AutopilotGlobalPolicy["authMode"]) : D.authMode,
    apiUntil: /^\d{4}-\d{2}-\d{2}$/.test(row.apiUntil) ? row.apiUntil : D.apiUntil,
    weeklyAnalysis: row.weeklyAnalysis,
    weeklyAnalysisIntervalDays: row.weeklyAnalysisIntervalDays,
    protectedPaths: readStringList(row.protectedPaths) ?? [...D.protectedPaths],
    deployTimeoutMinutes: row.deployTimeoutMinutes,
    postDeploySettleSeconds: row.postDeploySettleSeconds,
    eventMinIntervalMinutes: row.eventMinIntervalMinutes,
    currentAuthMode: row.currentAuthMode === "API" || row.currentAuthMode === "SUBSCRIPTION" ? row.currentAuthMode : null,
    authSwitchedAt: row.authSwitchedAt,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

function defaultGlobal(): AutopilotGlobalPolicy {
  return {
    ...D,
    autoApproveKinds: [...D.autoApproveKinds],
    autoApproveSources: [...D.autoApproveSources],
    autoApprovePriorities: [...D.autoApprovePriorities],
    autoApproveEfforts: [...D.autoApproveEfforts],
    protectedPaths: [...D.protectedPaths],
    currentAuthMode: null,
    authSwitchedAt: null,
    updatedBy: null,
    updatedAt: null,
  };
}

function toOverride(row: SiteRow): AutopilotSiteOverride {
  return {
    siteId: row.siteId,
    enabled: row.enabled,
    mergeEnabled: row.mergeEnabled,
    autoApproveKinds: readEnumList(row.autoApproveKinds, RECOMMENDATION_KINDS),
    autoApproveSources: readEnumList(row.autoApproveSources, RECOMMENDATION_SOURCES),
    autoApprovePriorities: readEnumList(row.autoApprovePriorities, RECOMMENDATION_PRIORITIES),
    autoApproveEfforts: readEnumList(row.autoApproveEfforts, RECOMMENDATION_EFFORTS),
    maxApprovalsPerDay: row.maxApprovalsPerDay,
    maxOpenPrs: row.maxOpenPrs,
    maxMergesPerDay: row.maxMergesPerDay,
    monthlyBudgetUsd: row.monthlyBudgetUsd,
    weeklyAnalysis: row.weeklyAnalysis,
    protectedPaths: readStringList(row.protectedPaths),
    editorialRulesPaths: readStringList(row.editorialRulesPaths),
    keyPages: readStringList(row.keyPages),
    deployWorkflow: row.deployWorkflow,
    pausedAt: row.pausedAt,
    pauseReason: row.pauseReason,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

const json = (v: unknown[] | null): string | null => (v === null ? null : JSON.stringify(v));

// ── Politique globale ────────────────────────────────────────

export async function loadGlobalPolicy(): Promise<AutopilotGlobalPolicy> {
  const row = await prisma.autopilotPolicy.findUnique({ where: { id: GLOBAL_ID } });
  return row ? toGlobal(row) : defaultGlobal();
}

export async function saveGlobalPolicy(patch: GlobalPolicyPatch, by: Actor): Promise<AutopilotGlobalPolicy> {
  const parsed = globalPolicyPatchSchema.safeParse(patch);
  if (!parsed.success) throw new PolitiqueInvalide(parsed.error.issues[0]?.message ?? "Réglage invalide.");
  const { autoApproveKinds, autoApproveSources, autoApprovePriorities, autoApproveEfforts, protectedPaths, ...plain } = parsed.data;
  const data = {
    ...plain,
    ...(autoApproveKinds !== undefined ? { autoApproveKinds: JSON.stringify(autoApproveKinds) } : {}),
    ...(autoApproveSources !== undefined ? { autoApproveSources: JSON.stringify(autoApproveSources) } : {}),
    ...(autoApprovePriorities !== undefined ? { autoApprovePriorities: JSON.stringify(autoApprovePriorities) } : {}),
    ...(autoApproveEfforts !== undefined ? { autoApproveEfforts: JSON.stringify(autoApproveEfforts) } : {}),
    ...(protectedPaths !== undefined ? { protectedPaths: JSON.stringify(protectedPaths) } : {}),
    updatedBy: by,
  };
  const row = await prisma.autopilotPolicy.upsert({
    where: { id: GLOBAL_ID },
    create: { id: GLOBAL_ID, autoApproveSources: JSON.stringify(D.autoApproveSources), ...data },
    update: data,
  });
  return toGlobal(row);
}

// ── Surcharge par site ───────────────────────────────────────

export async function loadSiteOverride(siteId: string): Promise<AutopilotSiteOverride | null> {
  const row = await prisma.autopilotSitePolicy.findUnique({ where: { siteId } });
  return row ? toOverride(row) : null;
}

async function requireSite(siteId: string): Promise<{ domain: string }> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) throw new PolitiqueInvalide("Site introuvable.");
  return { domain: site.domain };
}

export async function saveSiteOverride(siteId: string, patch: SitePolicyPatch, by: Actor): Promise<AutopilotSiteOverride> {
  const parsed = sitePolicyPatchSchema.safeParse(patch);
  if (!parsed.success) throw new PolitiqueInvalide(parsed.error.issues[0]?.message ?? "Réglage invalide.");
  const site = await requireSite(siteId);
  const foreignHost = keyPagesForeignHostError(site.domain, parsed.data.keyPages);
  if (foreignHost) throw new PolitiqueInvalide(foreignHost);
  const { autoApproveKinds, autoApproveSources, autoApprovePriorities, autoApproveEfforts, protectedPaths, editorialRulesPaths, keyPages, ...plain } =
    parsed.data;
  const data = {
    ...plain,
    ...(autoApproveKinds !== undefined ? { autoApproveKinds: json(autoApproveKinds) } : {}),
    ...(autoApproveSources !== undefined ? { autoApproveSources: json(autoApproveSources) } : {}),
    ...(autoApprovePriorities !== undefined ? { autoApprovePriorities: json(autoApprovePriorities) } : {}),
    ...(autoApproveEfforts !== undefined ? { autoApproveEfforts: json(autoApproveEfforts) } : {}),
    ...(protectedPaths !== undefined ? { protectedPaths: json(protectedPaths) } : {}),
    ...(editorialRulesPaths !== undefined ? { editorialRulesPaths: json(editorialRulesPaths) } : {}),
    ...(keyPages !== undefined ? { keyPages: json(keyPages) } : {}),
    updatedBy: by,
  };
  const row = await prisma.autopilotSitePolicy.upsert({ where: { siteId }, create: { siteId, ...data }, update: data });
  return toOverride(row);
}

// ── Politique effective ──────────────────────────────────────

export async function loadEffectivePolicy(siteId: string): Promise<EffectiveAutopilotPolicy> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true } });
  if (!site) throw new PolitiqueInvalide("Site introuvable.");
  const [global, override, repos] = await Promise.all([
    loadGlobalPolicy(),
    loadSiteOverride(siteId),
    prisma.projectRepo.count({ where: { siteId: keywordSiteKey(site) } }),
  ]);
  return mergePolicy(global, override, { siteId, repoLinked: repos > 0 });
}

/** Politique effective de tous les sites non archivés, en un nombre fixe de requêtes (4). */
export async function listEffectivePolicies(): Promise<EffectiveAutopilotPolicy[]> {
  const [global, sites, overrides, repos] = await Promise.all([
    loadGlobalPolicy(),
    prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, umamiWebsiteId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    prisma.autopilotSitePolicy.findMany(),
    prisma.projectRepo.findMany({ where: { siteId: { not: null } }, select: { siteId: true } }),
  ]);
  const byId = new Map(overrides.map((o) => [o.siteId, toOverride(o)]));
  const linked = new Set(repos.map((r) => r.siteId));
  return sites.map((s) => mergePolicy(global, byId.get(s.id) ?? null, { siteId: s.id, repoLinked: linked.has(keywordSiteKey(s)) }));
}

// ── Suspension des fusions ───────────────────────────────────

/** Suspend les fusions d'un site. Idempotent : un site déjà suspendu garde sa date et son motif d'origine. */
export async function pauseSite(siteId: string, reason: string, now: Date = new Date()): Promise<AutopilotSiteOverride> {
  await requireSite(siteId);
  const existing = await prisma.autopilotSitePolicy.findUnique({ where: { siteId } });
  if (existing?.pausedAt) return toOverride(existing);
  const data = { pausedAt: now, pauseReason: maskAndClip(reason, PAUSE_REASON_MAX_CHARS) };
  const row = await prisma.autopilotSitePolicy.upsert({ where: { siteId }, create: { siteId, ...data, updatedBy: "SYSTEM" }, update: data });
  return toOverride(row);
}

/** Reprend les fusions d'un site ; renvoie null s'il n'a aucune surcharge (rien à faire). */
export async function resumeSite(siteId: string): Promise<AutopilotSiteOverride | null> {
  const existing = await prisma.autopilotSitePolicy.findUnique({ where: { siteId } });
  if (!existing) return null;
  if (!existing.pausedAt && existing.pauseReason === null) return toOverride(existing);
  const row = await prisma.autopilotSitePolicy.update({ where: { siteId }, data: { pausedAt: null, pauseReason: null } });
  return toOverride(row);
}

// ── Mode d'authentification résolu ───────────────────────────

/** Mémorise le mode résolu ; renvoie vrai s'il a changé (y compris au tout premier enregistrement). Atomique. */
export async function recordAuthSwitch(mode: ResolvedAuthMode, now: Date = new Date()): Promise<boolean> {
  await prisma.autopilotPolicy.upsert({ where: { id: GLOBAL_ID }, create: { id: GLOBAL_ID }, update: {} });
  const res = await prisma.autopilotPolicy.updateMany({
    where: { id: GLOBAL_ID, OR: [{ currentAuthMode: null }, { currentAuthMode: { not: mode } }] },
    data: { currentAuthMode: mode, authSwitchedAt: now },
  });
  return res.count > 0;
}

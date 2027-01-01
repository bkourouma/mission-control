import type { PrismaClient } from "@/generated/prisma/client";
import { formatUsdNumber } from "@/lib/format-usd";
import { estimateSerpTasksCost, roundUsd } from "@/lib/dataforseo/config";
import { seDomainForLocationCode } from "@/lib/dataforseo/locations";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { getSpendStatus, monthKey } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import type { DataForSeoClient, SerpTaskInput } from "@/lib/dataforseo/client";
import { HttpError } from "@/lib/http";
import { PENDING_MAX_AGE_MS, PENDING_SERVICE, NOT_CONFIGURED_MESSAGE } from "@/lib/seo/rank-collect";
import { baseRankTag, buildRankTag, type RankKey } from "@/lib/seo/rank-collect-logic";
import { loadOnDemandOutcomes, recordRankEvent } from "@/lib/seo/rank-events";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import {
  ON_DEMAND_MAX_KEYWORDS,
  ON_DEMAND_MIN_INTERVAL_MS,
  type BudgetInfo,
  type FailureSource,
  type OnDemandAccepted,
  type OnDemandRefused,
  type OnDemandResponse,
  type RefusalReason,
} from "@/lib/seo/rank-releve-types";
import { formatDevicesFr, normalizeDevices } from "@/lib/seo/rank-releve-selection";
import { RANK_DEPTH, weekStartOf, type RankDevice } from "@/lib/seo/rank-types";

/**
 * Relevé de positions à la demande : quelques mots-clés relevés tout de suite (file standard DataForSEO, JAMAIS la file
 * prioritaire). Le résultat est ingéré par le worker (voir `onDemandTick`) : cette fonction n'attend aucun résultat.
 *
 * Garde-fous : plafond mensuel (refus `cap`), pas de doublon avec un relevé en cours (`already_pending`), pas de nouveau relevé
 * moins d'une heure après le précédent (`recent`), anti double clic et concurrence (marqueur écrit AVANT l'envoi, le plus ancien gagne).
 */

export interface OnDemandOptions {
  /** null = DataForSEO non configuré : 503, rien n'est appelé. */
  client: DataForSeoClient | null;
  prisma?: PrismaClient;
  siteId: string;
  keywordIds: string[];
  device: RankDevice;
  /**
   * Appareils relevés (1 ou 2, ordinateur puis mobile), prioritaires sur `device`. Une tâche par mot-clé ET par appareil ; la réponse
   * porte alors `tasks`, `devices` et `device` sur chaque mot-clé accepté ou refusé. Absent : comportement historique (un seul appareil).
   */
  devices?: RankDevice[];
  dryRun?: boolean;
  now?: Date;
  /** Plafond mensuel (dollars) si différent du plafond par défaut. */
  monthlyCapUsd?: number;
}

const MESSAGES = {
  not_found: "Mot-clé introuvable ou non suivi sur ce site.",
  no_location: "Pays inconnu : précisez un lieu dans les paramètres du site ou sur le mot-clé.",
  already_pending: "Un relevé est déjà en cours pour ce mot-clé.",
  recent: "Ce mot-clé a déjà été relevé il y a moins d'une heure.",
  cap: "Plafond mensuel DataForSEO : budget restant insuffisant.",
} as const;
const UNCERTAIN_MESSAGE = "Création incertaine : le relevé sera retrouvé au prochain passage.";
const INTERRUPTED_MESSAGE = "L'envoi du relevé a été interrompu : création incertaine, retrouvée au prochain passage.";
const SEND_FAILED_MESSAGE = "Le relevé n'a pas pu être envoyé à DataForSEO.";

const REASON_LABELS: Record<RefusalReason, string> = {
  cap: "budget mensuel insuffisant",
  already_pending: "relevé déjà en cours",
  recent: "relevé il y a moins d'une heure",
  no_location: "pays inconnu",
  not_found: "mot-clé introuvable",
  rejected: "refusé par DataForSEO",
  send_error: "envoi impossible",
};

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

// ─────────────────────────────────────────────────────────────
// Verrou du processus : les demandes d'un même processus passent l'une après l'autre
// ─────────────────────────────────────────────────────────────

let chain: Promise<unknown> = Promise.resolve();

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

// ─────────────────────────────────────────────────────────────
// Aides
// ─────────────────────────────────────────────────────────────

function formatUsd(value: number): string {
  return formatUsdNumber(value);
}

function keyString(key: RankKey): string {
  return `${key.keywordId}|${key.device}|${key.locationCode}|${key.weekStart}`;
}

interface Candidate {
  keywordId: string;
  query: string;
  languageCode: string;
  seDomain?: string;
  key: RankKey;
  /** Étiquette `:od` de la tâche. */
  tag: string;
  /** Étiquette du relevé hebdomadaire de la même clé. */
  weeklyTag: string;
  /** Étiquette `:cf` (confirmation automatique) de la même clé. */
  confirmTag: string;
}

async function deleteMarkerRows(db: PrismaClient, ids: number[]): Promise<void> {
  if (ids.length > 0) await db.dataForSeoSpend.deleteMany({ where: { id: { in: ids } } });
}

function summarize(launched: number, estimatedUsd: number, refused: OnDemandRefused[], dryRun: boolean): string {
  const refusedPart = (() => {
    if (refused.length === 0) return "";
    if (refused.length === 1) return refused[0]!.message;
    const counts = new Map<RefusalReason, number>();
    for (const r of refused) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
    return [...counts].map(([reason, n]) => `${n} × ${REASON_LABELS[reason]}`).join(", ") + ".";
  })();
  if (dryRun) {
    return launched > 0
      ? `Simulation : ${launched} relevé(s) seraient lancé(s) (≈ ${formatUsd(estimatedUsd)} $).${refusedPart ? ` Refusés : ${refusedPart}` : ""}`
      : `Simulation : aucun relevé ne serait lancé${refusedPart ? ` : ${refusedPart}` : "."}`;
  }
  if (launched > 0) {
    return `${launched} relevé(s) lancé(s) (≈ ${formatUsd(estimatedUsd)} $). Résultat dans quelques minutes.${refusedPart ? ` Refusés : ${refusedPart}` : ""}`;
  }
  return `Aucun relevé lancé${refusedPart ? ` : ${refusedPart}` : "."}`;
}

/** Synthèse en mode « appareils » : nombre exact de tâches (un mot-clé x un appareil) et appareils. */
function summarizeDevices(accepted: Candidate[], estimatedUsd: number, refused: OnDemandRefused[], devices: RankDevice[], dryRun: boolean): string {
  const n = accepted.length;
  const keywords = new Set(accepted.map((c) => c.keywordId)).size;
  const refusedPart = (() => {
    if (refused.length === 0) return "";
    if (refused.length <= 2) return refused.map((r) => (r.device ? `${formatDevicesFr([r.device], true)} : ${r.message}` : r.message)).join(" ");
    const counts = new Map<RefusalReason, number>();
    for (const r of refused) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
    return [...counts].map(([reason, c]) => `${c} × ${REASON_LABELS[reason]}`).join(", ") + ".";
  })();
  const label = formatDevicesFr(devices);
  const detail = `${n} tâche${n > 1 ? "s" : ""} (${keywords} mot${keywords > 1 ? "s" : ""}-clé${keywords > 1 ? "s" : ""} x ${label}), ≈ ${formatUsd(estimatedUsd)} $`;
  if (n === 0) return `${dryRun ? "Simulation : aucune tâche ne serait lancée" : "Aucune tâche lancée"}${refusedPart ? ` : ${refusedPart}` : "."}`;
  return `${dryRun ? "Simulation : " : ""}${dryRun ? detail : `${n} tâche${n > 1 ? "s" : ""} lancée${n > 1 ? "s" : ""} (${keywords} mot${keywords > 1 ? "s" : ""}-clé${keywords > 1 ? "s" : ""} x ${label}), ≈ ${formatUsd(estimatedUsd)} $. Résultat dans quelques minutes`}.${refusedPart ? ` Refusés : ${refusedPart}` : ""}`;
}

// ─────────────────────────────────────────────────────────────
// requestOnDemandRanks
// ─────────────────────────────────────────────────────────────

export function requestOnDemandRanks(opts: OnDemandOptions): Promise<OnDemandResponse> {
  return serialize(() => run(opts));
}

async function run(opts: OnDemandOptions): Promise<OnDemandResponse> {
  const now = opts.now ?? new Date();
  const db = opts.prisma ?? (await defaultPrisma());
  const dryRun = opts.dryRun === true;
  const keywordIds = [...new Set(opts.keywordIds)];
  const devicesMode = opts.devices !== undefined;
  const devs: RankDevice[] = devicesMode ? normalizeDevices(opts.devices!) : [opts.device];
  if (devs.length === 0) throw new HttpError(400, "Choisissez au moins un appareil.");
  if (keywordIds.length === 0 || keywordIds.length > ON_DEMAND_MAX_KEYWORDS) {
    throw new HttpError(400, `Choisissez entre 1 et ${ON_DEMAND_MAX_KEYWORDS} mots-clés.`);
  }

  const site = await db.site.findUnique({ where: { id: opts.siteId }, select: { id: true, country: true, language: true, archivedAt: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : aucun relevé de position ne peut être lancé.");
  const client = opts.client;
  if (!client) throw new HttpError(503, NOT_CONFIGURED_MESSAGE);

  const weekStart = weekStartOf(now);
  const rows = await db.seoKeyword.findMany({
    where: { id: { in: keywordIds }, seoSiteId: site.id, status: "TRACKED" },
    select: { id: true, query: true, locationCode: true, languageCode: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));

  const refusals = new Map<string, OnDemandRefused>();
  const refuse = (keywordId: string, query: string | null, reason: RefusalReason, message: string, device?: RankDevice) => {
    const entry: OnDemandRefused = { keywordId, query, reason, message };
    if (devicesMode && device) entry.device = device;
    refusals.set(`${keywordId}|${device ?? ""}`, entry);
  };

  // a. Mots-clés
  const candidates: Candidate[] = [];
  for (const id of keywordIds) {
    const row = byId.get(id);
    if (!row) {
      for (const device of devs) refuse(id, null, "not_found", MESSAGES.not_found, device);
      continue;
    }
    const place = resolveKeywordPlace(row, site);
    if (!place) {
      for (const device of devs) refuse(id, row.query, "no_location", MESSAGES.no_location, device);
      continue;
    }
    const seDomain = seDomainForLocationCode(place.locationCode, site.country);
    for (const device of devs) {
      const key: RankKey = { keywordId: id, device, locationCode: place.locationCode, weekStart };
      candidates.push({
        keywordId: id,
        query: row.query,
        languageCode: place.languageCode,
        ...(seDomain ? { seDomain } : {}),
        key,
        tag: buildRankTag({ ...key, onDemand: true }),
        weeklyTag: buildRankTag(key),
        confirmTag: buildRankTag({ ...key, confirm: true }),
      });
    }
  }

  // b. Déjà en cours / récent
  if (candidates.length > 0) {
    const cutoff = new Date(now.getTime() - PENDING_MAX_AGE_MS);
    const markers = await db.dataForSeoSpend.findMany({
      where: { service: PENDING_SERVICE, createdAt: { gte: cutoff }, taskId: { in: candidates.flatMap((c) => [c.tag, c.weeklyTag, c.confirmTag]) } },
      select: { taskId: true },
    });
    const pendingTags = new Set(markers.map((m) => m.taskId));
    const recentChecks = await db.seoRankCheck.findMany({
      where: {
        source: "dataforseo",
        keywordId: { in: candidates.map((c) => c.keywordId) },
        weekStart,
        checkedAt: { gt: new Date(now.getTime() - ON_DEMAND_MIN_INTERVAL_MS) },
      },
      select: { keywordId: true, device: true, locationCode: true, weekStart: true },
    });
    const recent = new Set(recentChecks.map((r) => `${r.keywordId}|${r.device}|${r.locationCode}|${r.weekStart}`));
    // Un relevé payé dont la page était illisible laisse la ligne de la semaine telle quelle : sa date n'est que dans le journal.
    const outcomes = await loadOnDemandOutcomes(db, { siteId: site.id, since: new Date(now.getTime() - ON_DEMAND_MIN_INTERVAL_MS + 1) });
    for (let i = candidates.length - 1; i >= 0; i--) {
      const c = candidates[i]!;
      if (pendingTags.has(c.tag) || pendingTags.has(c.weeklyTag) || pendingTags.has(c.confirmTag)) {
        refuse(c.keywordId, c.query, "already_pending", MESSAGES.already_pending, c.key.device);
        candidates.splice(i, 1);
      } else if (recent.has(keyString(c.key)) || outcomes.get(c.tag)?.noResult === false) {
        refuse(c.keywordId, c.query, "recent", MESSAGES.recent, c.key.device);
        candidates.splice(i, 1);
      }
    }
  }

  // c. Plafond mensuel
  const spend = await getSpendStatus({ ledger: createPrismaSpendLedger(db as unknown as PrismaLike), capUsd: opts.monthlyCapUsd, now: () => now });
  const budget: BudgetInfo = { month: spend.month, spentUsd: spend.spentUsd, capUsd: spend.capUsd, remainingUsd: spend.remainingUsd, paused: spend.paused };
  const unitCostUsd = estimateSerpTasksCost(1, RANK_DEPTH);
  let accepted: Candidate[] = [];
  let cumulative = 0;
  for (const c of candidates) {
    const next = roundUsd(cumulative + unitCostUsd);
    if (!spend.paused && next <= spend.remainingUsd) {
      cumulative = next;
      accepted.push(c);
    } else {
      refuse(c.keywordId, c.query, "cap", MESSAGES.cap, c.key.device);
    }
  }

  const ordered = (list: Map<string, OnDemandRefused>): OnDemandRefused[] =>
    keywordIds.flatMap((id) => devs.flatMap((d) => (list.has(`${id}|${d}`) ? [list.get(`${id}|${d}`)!] : [])));
  const toAccepted = (list: Candidate[]): OnDemandAccepted[] =>
    list.map((c) => (devicesMode ? { keywordId: c.keywordId, query: c.query, device: c.key.device } : { keywordId: c.keywordId, query: c.query }));
  /** Champs ajoutés à la réponse uniquement en mode « appareils » (les réponses historiques restent identiques). */
  const extra = (list: Candidate[]): Pick<OnDemandResponse, "tasks" | "devices"> => (devicesMode ? { tasks: list.length, devices: devs } : {});

  // d. Simulation : rien n'est écrit
  if (dryRun) {
    const estimatedUsd = estimateSerpTasksCost(accepted.length, RANK_DEPTH);
    const refused = ordered(refusals);
    return {
      dryRun: true,
      launched: false,
      runId: null,
      unitCostUsd,
      estimatedUsd,
      budget,
      accepted: toAccepted(accepted),
      refused,
      message: devicesMode ? summarizeDevices(accepted, estimatedUsd, refused, devs, true) : summarize(accepted.length, estimatedUsd, refused, true),
      ...extra(accepted),
    };
  }

  // e. Envoi réel
  let runId: string | null = null;
  let uncertainCount = 0;
  const keptAccepted = new Set<string>();
  const logFailure = async (c: Candidate, source: FailureSource, message: string) => {
    try {
      await recordRankEvent(db, { type: "failure", siteId: site.id, at: now.toISOString(), tag: c.tag, source, message, onDemand: true });
    } catch {
      // journal indisponible : sans conséquence sur l'envoi
    }
  };

  if (accepted.length > 0) {
    // (i) Réservation : un marqueur par tâche ; le plus ancien marqueur de la clé gagne, les autres se retirent.
    const month = monthKey(now);
    const markerIds = new Map<string, number>();
    for (const c of accepted) {
      const row = await db.dataForSeoSpend.create({
        data: { month, createdAt: now, service: PENDING_SERVICE, costUsd: 0, taskId: c.tag },
        select: { id: true },
      });
      markerIds.set(c.tag, row.id);
    }
    const group = await db.dataForSeoSpend.findMany({
      where: { service: PENDING_SERVICE, createdAt: { gte: new Date(now.getTime() - PENDING_MAX_AGE_MS) }, taskId: { in: accepted.flatMap((c) => [c.tag, c.weeklyTag, c.confirmTag]) } },
      select: { id: true, taskId: true },
      orderBy: { id: "asc" },
    });
    const oldest = new Map<string, number>();
    for (const m of group) {
      if (!m.taskId) continue;
      const base = baseRankTag(m.taskId);
      if (!oldest.has(base)) oldest.set(base, m.id);
    }
    const lost: number[] = [];
    accepted = accepted.filter((c) => {
      const mine = markerIds.get(c.tag)!;
      if (oldest.get(c.weeklyTag) === mine) return true;
      lost.push(mine);
      refuse(c.keywordId, c.query, "already_pending", MESSAGES.already_pending, c.key.device);
      return false;
    });
    await deleteMarkerRows(db, lost);

    if (accepted.length > 0) {
      const releaseTags = new Set<string>();
      // (ii) Journal : la demande
      // Un événement par appareil (le journal ne porte qu'un `device`) ; l'identifiant de la demande est celui du premier.
      for (const device of devs) {
        const own = accepted.filter((c) => c.key.device === device);
        if (own.length === 0) continue;
        try {
          const id = await recordRankEvent(db, {
            type: "request",
            siteId: site.id,
            at: now.toISOString(),
            device,
            tags: own.map((c) => c.tag),
            estimatedUsd: estimateSerpTasksCost(own.length, RANK_DEPTH),
          });
          if (runId === null && id !== null) runId = String(id);
        } catch {
          // journal indisponible : sans conséquence sur l'envoi
        }
      }

      // (iii) Envoi, résultat lu comme la collecte hebdomadaire
      const tasks: SerpTaskInput[] = accepted.map((c) => ({
        keyword: c.query,
        locationCode: c.key.locationCode,
        languageCode: c.languageCode,
        ...(c.seDomain ? { seDomain: c.seDomain } : {}),
        device: c.key.device,
        depth: RANK_DEPTH,
        tag: c.tag,
      }));
      const byTag = new Map(accepted.map((c) => [c.tag, c]));
      const refuseAndRelease = async (c: Candidate, reason: RefusalReason, message: string) => {
        releaseTags.add(c.tag);
        refuse(c.keywordId, c.query, reason, message, c.key.device);
        await logFailure(c, "post", message);
      };
      let uncertainTags = new Set<string>();
      try {
        const result = await client.serp.postTasks(tasks);
        const postedTags = new Set(result.posted.map((p) => p.tag).filter((t): t is string => Boolean(t)));
        uncertainTags = new Set(result.uncertain.map((t) => t.tag).filter((t): t is string => Boolean(t)));
        for (const f of result.failed) {
          const c = f.task.tag ? byTag.get(f.task.tag) : undefined;
          if (c) await refuseAndRelease(c, "rejected", f.message);
        }
        for (const t of result.notPosted) {
          const c = t.tag ? byTag.get(t.tag) : undefined;
          if (!c) continue;
          if (result.capReached) await refuseAndRelease(c, "cap", MESSAGES.cap);
          else await refuseAndRelease(c, "send_error", result.interruption?.message ?? SEND_FAILED_MESSAGE);
        }
        for (const c of accepted) {
          if (postedTags.has(c.tag) || releaseTags.has(c.tag)) continue;
          // Ni posté ni refusé : création incertaine, le marqueur est conservé.
          uncertainTags.add(c.tag);
        }
        for (const tag of uncertainTags) {
          const c = byTag.get(tag);
          if (c) await logFailure(c, "post", result.interruption?.message ?? UNCERTAIN_MESSAGE);
        }
      } catch (err) {
        if (err instanceof DataForSeoCapReachedError) {
          for (const c of accepted) await refuseAndRelease(c, "cap", MESSAGES.cap);
        } else if (err instanceof DataForSeoApiError && !err.retryable) {
          for (const c of accepted) await refuseAndRelease(c, "send_error", err.message);
        } else {
          // Création incertaine : on garde les marqueurs (la tâche a pu être créée et facturée).
          const message = err instanceof DataForSeoApiError ? `${err.message} Création incertaine : retrouvée au prochain passage.` : INTERRUPTED_MESSAGE;
          for (const c of accepted) {
            uncertainTags.add(c.tag);
            await logFailure(c, "post", message);
          }
        }
      }
      uncertainCount = [...uncertainTags].filter((t) => !releaseTags.has(t)).length;
      if (releaseTags.size > 0) await deleteMarkerRows(db, [...releaseTags].map((t) => markerIds.get(t)!).filter((id) => id !== undefined));
      for (const c of accepted) if (!releaseTags.has(c.tag)) keptAccepted.add(c.tag);
    }
  }

  const finalAccepted = accepted.filter((c) => keptAccepted.has(c.tag));
  const launched = finalAccepted.length > 0;
  const estimatedUsd = estimateSerpTasksCost(finalAccepted.length, RANK_DEPTH);
  const refused = ordered(refusals);
  return {
    dryRun: false,
    launched,
    runId: launched ? runId : null,
    unitCostUsd,
    estimatedUsd,
    budget,
    accepted: toAccepted(finalAccepted),
    refused,
    message: (devicesMode ? summarizeDevices(finalAccepted, estimatedUsd, refused, devs, false) : summarize(finalAccepted.length, estimatedUsd, refused, false)) + (uncertainCount > 0 ? ` Création incertaine pour ${uncertainCount} relevé(s) : retrouvé(s) au prochain passage.` : ""),
    ...extra(finalAccepted),
  };
}

// ─────────────────────────────────────────────────────────────
// Passage du worker (relevés à la demande)
// ─────────────────────────────────────────────────────────────

export interface OnDemandTickDeps {
  /** Verrou partagé avec la collecte hebdomadaire (`rankTick`). */
  isBusy: () => boolean;
  setBusy: (busy: boolean) => void;
  /** null = DataForSEO non configuré. */
  getClient: () => DataForSeoClient | null;
  countPending: () => Promise<number>;
  ingestPending: (opts: { client: DataForSeoClient }) => Promise<{ ingested: number; ingestErrors: number; error?: string }>;
  log: (message: string) => void;
}

/**
 * Passage du worker, toutes les minutes : ne fait AUCUN appel réseau tant qu'aucun relevé à la demande n'est en attente ; sinon
 * récupère les résultats prêts (gratuit : ni envoi ni plafond). Partage le verrou de `rankTick` ; le verrou est toujours libéré,
 * même en cas d'erreur.
 *
 * Fenêtre résiduelle connue : le verrou est contrôlé deux fois (avant et après le comptage asynchrone) mais ce passage n'attend
 * pas la collecte hebdomadaire, et le marqueur d'un relevé à la demande peut être lu par `collectRanks` pendant que celui-ci
 * s'exécute. Dans ce cas rare, une même combinaison peut être envoyée deux fois (une fois à la demande, une fois par la collecte
 * hebdomadaire) : surcoût borné à une tâche par mot-clé et par appareil, soit au plus 0,0066 $ par doublon (file standard).
 */
export async function runOnDemandTick(deps: OnDemandTickDeps): Promise<void> {
  if (deps.isBusy()) return;
  const client = deps.getClient();
  if (!client) return;
  try {
    if ((await deps.countPending()) === 0) return;
  } catch (err) {
    deps.log(`✗ relevé de position à la demande : ${(err as Error).message}`);
    return;
  }
  if (deps.isBusy()) return;
  deps.setBusy(true);
  try {
    const r = await deps.ingestPending({ client });
    if (r.ingested) deps.log(`🔎 ${r.ingested} relevé(s) à la demande enregistré(s)`);
    if (r.ingestErrors) deps.log(`⚠ ${r.ingestErrors} relevé(s) à la demande non lu(s) : nouvelle tentative au prochain passage`);
    if (r.error) deps.log(`✗ relevé de position à la demande : ${r.error}`);
  } catch (err) {
    deps.log(`✗ relevé de position à la demande : ${(err as Error).message}`);
  } finally {
    deps.setBusy(false);
  }
}

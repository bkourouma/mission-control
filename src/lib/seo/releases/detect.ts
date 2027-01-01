/**
 * Détection des mises en ligne à suivre, UNIQUEMENT par lecture en base (rien n'est accroché au code de fusion : une erreur ici ne
 * peut pas faire échouer une fusion). Deux sources réunies et dédoublonnées par site et par `ref` (« pr:depot#numéro », minuscules) :
 * les annotations écrites à la fusion (`SeoChartAnnotation`) et les recommandations de code dont la PR est fusionnée (fusions à la main).
 */
import { prisma } from "@/lib/db";
import { findSiteRepo } from "../autopilote/depot-site";
import { maskSecrets } from "../superviseur/masque";
import { isNotSetPage, normalizePageKey } from "../traffic-url";
import { ACTIVATION_TOLERANCE_HOURS } from "./types";

const DAY_MS = 86_400_000;
/** Aucune mise en ligne plus ancienne que ce nombre de jours n'est suivie (borne aussi les requêtes). */
export const DETECTION_MAX_AGE_DAYS = 40;
/** Marge des filtres de requête : la mise en ligne (déploiement) peut suivre la fusion de quelques jours. */
const QUERY_MARGIN_DAYS = 3;

export interface DetectedRelease {
  siteId: string;
  ref: string;
  repo: string;
  prNumber: number;
  title: string;
  prUrl: string | null;
  /** Clés de page (`normalizePageKey`), triées. */
  pages: string[];
  releasedAt: Date;
}

export const releaseRef = (repo: string, prNumber: number): string => `pr:${repo.toLowerCase()}#${prNumber}`;

/** Clé de page exploitable, ou null (adresse vide, route à segment dynamique). */
export function releasePageKey(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const key = normalizePageKey(raw.trim());
  return isNotSetPage(key) || /\[.*\]/.test(key) ? null : key;
}

/** Date d'activation du suivi (créée au premier passage). */
export async function ensureActivation(now: Date): Promise<Date> {
  try {
    const row = await prisma.seoReleaseActivation.upsert({ where: { id: "default" }, update: {}, create: { id: "default", activatedAt: now } });
    return row.activatedAt;
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== "P2002") throw err;
    return (await prisma.seoReleaseActivation.findUniqueOrThrow({ where: { id: "default" } })).activatedAt;
  }
}

interface Accumulator {
  siteId: string;
  ref: string;
  repo: string;
  prNumber: number;
  annotationTitle: string | null;
  recoTitle: string | null;
  prUrl: string | null;
  pages: Set<string>;
  mergedAt: Date | null;
  /** Vrai dès qu'une source atteste la fusion (annotation, ou recommandation « MERGED » datée). */
  merged: boolean;
  waiting: boolean;
  failed: boolean;
  deployedAt: Date | null;
}

function readDetail(detail: string | null): { mergedAt: Date | null; pages: unknown[] } {
  try {
    const d = JSON.parse(detail ?? "{}") as { mergedAt?: unknown; pages?: unknown; pagesProbables?: unknown };
    const mergedAt = typeof d.mergedAt === "string" ? new Date(d.mergedAt) : null;
    return {
      mergedAt: mergedAt && !Number.isNaN(mergedAt.getTime()) ? mergedAt : null,
      pages: [...(Array.isArray(d.pages) ? d.pages : []), ...(Array.isArray(d.pagesProbables) ? d.pagesProbables : [])],
    };
  } catch {
    return { mergedAt: null, pages: [] };
  }
}

const repoFromPrUrl = (url: string | null): string | null => /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/i.exec(url ?? "")?.[1] ?? null;

function getOrCreate(map: Map<string, Accumulator>, siteId: string, repo: string, prNumber: number): Accumulator {
  const ref = releaseRef(repo, prNumber);
  const key = `${siteId} ${ref}`;
  let acc = map.get(key);
  if (!acc) {
    acc = { siteId, ref, repo, prNumber, annotationTitle: null, recoTitle: null, prUrl: null, pages: new Set(), mergedAt: null, merged: false, waiting: false, failed: false, deployedAt: null };
    map.set(key, acc);
  }
  return acc;
}

/**
 * Mises en ligne à suivre et pas encore figées. Une erreur sur un élément est comptée par `onError` sans arrêter les autres.
 */
export async function detectReleases(now: Date, activatedAt: Date, onError: (label: string, err: unknown) => void): Promise<DetectedRelease[]> {
  const since = new Date(Math.max(activatedAt.getTime() - ACTIVATION_TOLERANCE_HOURS * 3_600_000, now.getTime() - DETECTION_MAX_AGE_DAYS * DAY_MS));
  const querySince = new Date(since.getTime() - QUERY_MARGIN_DAYS * DAY_MS);
  const found = new Map<string, Accumulator>();

  const annotations = await prisma.seoChartAnnotation.findMany({
    where: { siteId: { not: null }, site: { is: { archivedAt: null } }, ref: { startsWith: "pr:" }, date: { gte: querySince.toISOString().slice(0, 10) } },
    select: { siteId: true, ref: true, date: true, label: true, url: true, detail: true },
  });
  for (const a of annotations) {
    const m = /^pr:([^#\s]+)#(\d+)$/.exec(a.ref ?? "");
    if (!m || !a.siteId) continue;
    const acc = getOrCreate(found, a.siteId, m[1]!, Number(m[2]));
    const detail = readDetail(a.detail);
    // Sans date de fusion dans le détail : début du jour de l'annotation (la référence reste forcément antérieure à la mise en ligne).
    acc.mergedAt = detail.mergedAt ?? new Date(`${a.date}T00:00:00Z`);
    acc.merged = true;
    acc.annotationTitle = a.label.replace(/^PR n°\d+\s*:\s*/, "");
    acc.prUrl = a.url ?? acc.prUrl;
    for (const p of detail.pages) {
      const key = releasePageKey(p);
      if (key) acc.pages.add(key);
    }
  }

  const recos = await prisma.seoRecommendation.findMany({
    where: {
      kind: "CODE",
      prNumber: { not: null },
      site: { archivedAt: null },
      autopilotState: { is: { OR: [{ mergedAt: { gte: querySince } }, { deployFinishedAt: { gte: querySince } }] } },
    },
    select: {
      siteId: true, title: true, pageUrl: true, prUrl: true, prNumber: true, prState: true,
      autopilotState: { select: { mergedAt: true, deployState: true, deployFinishedAt: true } },
    },
  });
  const siteRepos = new Map<string, string | null>();
  for (const r of recos) {
    try {
      let repo = repoFromPrUrl(r.prUrl);
      if (!repo) {
        if (!siteRepos.has(r.siteId)) siteRepos.set(r.siteId, (await findSiteRepo(r.siteId))?.repo ?? null);
        repo = siteRepos.get(r.siteId) ?? null;
      }
      const state = r.autopilotState;
      if (!repo || !state || r.prNumber === null) continue;
      const merged = r.prState === "MERGED" && state.mergedAt !== null;
      // Une PR non déclarée fusionnée ne crée rien à elle seule, mais son état de déploiement s'applique à l'annotation.
      if (!merged && !found.has(`${r.siteId} ${releaseRef(repo, r.prNumber)}`)) continue;
      const acc = getOrCreate(found, r.siteId, repo, r.prNumber);
      acc.merged ||= merged;
      acc.mergedAt ??= state.mergedAt;
      acc.recoTitle ??= r.title;
      acc.prUrl ??= r.prUrl;
      const page = releasePageKey(r.pageUrl);
      if (page) acc.pages.add(page);
      if (state.deployState === "WAITING" || state.deployState === "RUNNING") acc.waiting = true;
      else if (state.deployState === "FAILED") acc.failed = true;
      else if (state.deployState === "SUCCEEDED" && state.deployFinishedAt) acc.deployedAt = state.deployFinishedAt;
    } catch (err) {
      onError(`recommandation de la PR n°${r.prNumber}`, err);
    }
  }

  const candidates: DetectedRelease[] = [];
  for (const a of found.values()) {
    // Déploiement en cours : on attend. Échec sans aucun succès : la PR n'est pas en ligne.
    if (!a.merged || a.waiting || (a.failed && !a.deployedAt) || a.pages.size === 0) continue;
    const releasedAt = a.deployedAt ?? a.mergedAt;
    if (!releasedAt || releasedAt < since || releasedAt > now) continue;
    candidates.push({
      siteId: a.siteId,
      ref: a.ref,
      repo: a.repo,
      prNumber: a.prNumber,
      title: maskSecrets(a.annotationTitle || a.recoTitle || `PR n°${a.prNumber}`).slice(0, 200),
      prUrl: a.prUrl ?? `https://github.com/${a.repo}/pull/${a.prNumber}`,
      pages: [...a.pages].sort(),
      releasedAt,
    });
  }
  if (candidates.length === 0) return [];
  const existing = await prisma.seoReleaseCheckup.findMany({
    where: { ref: { in: candidates.map((c) => c.ref) } },
    select: { siteId: true, ref: true },
  });
  const done = new Set(existing.map((e) => `${e.siteId} ${e.ref}`));
  return candidates.filter((c) => !done.has(`${c.siteId} ${c.ref}`));
}

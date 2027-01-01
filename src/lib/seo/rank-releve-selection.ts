import type { PrismaClient } from "@/generated/prisma/client";
import { loadOnDemandOutcomes } from "@/lib/seo/rank-events";
import { parseRankTag } from "@/lib/seo/rank-collect-logic";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { ON_DEMAND_MAX_KEYWORDS } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICE_LABELS, RANK_DEVICES, type RankDevice } from "@/lib/seo/rank-types";

/**
 * Choix automatique des mots-clés d'un relevé de positions à la demande lancé par le centre de pilotage (sans sélection manuelle).
 *
 * RÈGLE : parmi les mots-clés SUIVIS (TRACKED) du site qui ont un lieu connu (`resolveKeywordPlace`), on prend au plus
 * `ON_DEMAND_MAX_KEYWORDS` mots-clés :
 *  1. d'abord ceux JAMAIS relevés (aucun relevé source « dataforseo » pour l'appareil choisi), du plus ancien au plus récent
 *     (date de création, puis identifiant) ;
 *  2. puis ceux relevés LE PLUS ANCIENNEMENT (dernière date de relevé la plus lointaine), départagés par date de création puis identifiant.
 * Avec plusieurs appareils demandés : « jamais relevé » = jamais relevé sur AU MOINS UN des appareils ; sinon la date retenue est
 * la plus ancienne des dernières dates par appareil.
 * Les mots-clés sans lieu (pays inconnu) ne sont jamais choisis : le service les refuserait.
 */

/** Appareil du relevé hebdomadaire de référence : le premier de `RANK_DEVICES` (ordinateur). */
export const DEFAULT_RELEVE_DEVICE: RankDevice = RANK_DEVICES[0];

/** Appareils distincts, dans l'ordre de `RANK_DEVICES` (ordinateur puis mobile) ; les valeurs inconnues sont ignorées. */
export function normalizeDevices(devices: readonly RankDevice[]): RankDevice[] {
  return RANK_DEVICES.filter((d) => devices.includes(d));
}

/** « ordinateur », « mobile » ou « ordinateur et mobile » (majuscule initiale avec `capitalize`). */
export function formatDevicesFr(devices: readonly RankDevice[], capitalize = false): string {
  const text = normalizeDevices(devices)
    .map((d) => RANK_DEVICE_LABELS[d].toLowerCase())
    .join(" et ");
  return capitalize ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Ancienneté des relevés à la demande relus dans le journal pour choisir les mots-clés. */
const RECENT_OUTCOME_MS = 7 * 86_400_000;

export interface SelectionKeyword {
  id: string;
  createdAt: Date;
  /** Le lieu du mot-clé (ou du site) est connu. */
  hasPlace: boolean;
  /** Dernier relevé DataForSEO de l'appareil choisi, null si jamais relevé. */
  lastCheckedAt: Date | null;
}

/** Fonction pure : applique la règle ci-dessus et renvoie les identifiants choisis, dans l'ordre. */
export function selectKeywordsToRelease(keywords: SelectionKeyword[], limit: number = ON_DEMAND_MAX_KEYWORDS): string[] {
  const ordered = keywords
    .filter((k) => k.hasPlace)
    .sort((a, b) => {
      const aNever = a.lastCheckedAt === null;
      const bNever = b.lastCheckedAt === null;
      if (aNever !== bNever) return aNever ? -1 : 1;
      if (a.lastCheckedAt && b.lastCheckedAt) {
        const d = a.lastCheckedAt.getTime() - b.lastCheckedAt.getTime();
        if (d !== 0) return d;
      }
      const c = a.createdAt.getTime() - b.createdAt.getTime();
      if (c !== 0) return c;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  return ordered.slice(0, Math.max(0, limit)).map((k) => k.id);
}

export interface KeywordSelection {
  /** Identifiants choisis (au plus 10). */
  keywordIds: string[];
  /** Nombre de mots-clés suivis du site (avec ou sans lieu). */
  trackedCount: number;
}

/**
 * Lecture groupée (mots-clés suivis, `groupBy` des relevés, journal des relevés à la demande) puis sélection. `null` si le site est inconnu.
 */
export async function loadKeywordSelection(opts: { siteId: string; device?: RankDevice; devices?: RankDevice[]; prisma?: PrismaClient; limit?: number; now?: Date }): Promise<KeywordSelection | null> {
  const db = opts.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const site = await db.site.findUnique({ where: { id: opts.siteId }, select: { id: true, country: true, language: true } });
  if (!site) return null;
  const rows = await db.seoKeyword.findMany({
    where: { seoSiteId: site.id, status: "TRACKED" },
    select: { id: true, createdAt: true, locationCode: true, languageCode: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const wanted = opts.devices !== undefined && normalizeDevices(opts.devices).length > 0 ? normalizeDevices(opts.devices) : [opts.device ?? DEFAULT_RELEVE_DEVICE];
  // Un seul appareil : lecture historique (par mot-clé). Plusieurs : par mot-clé et par appareil.
  const lastChecks = await db.seoRankCheck.groupBy({
    by: wanted.length === 1 ? ["keywordId"] : ["keywordId", "device"],
    where: { siteId: site.id, source: "dataforseo", device: wanted.length === 1 ? wanted[0]! : { in: wanted } },
    _max: { checkedAt: true },
  });
  const perDevice = new Map(lastChecks.map((r) => [`${r.keywordId}|${wanted.length === 1 ? wanted[0] : (r as { device: string }).device}`, r._max.checkedAt ?? null]));
  // Un relevé récent sans effet sur la ligne (page illisible) compte comme un passage : sinon le même mot-clé serait rechoisi et repayé.
  const outcomes = await loadOnDemandOutcomes(db, { siteId: site.id, since: new Date((opts.now ?? new Date()).getTime() - RECENT_OUTCOME_MS) });
  for (const [tag, outcome] of outcomes) {
    const key = parseRankTag(tag);
    if (!key || !wanted.includes(key.device)) continue;
    const id = `${key.keywordId}|${key.device}`;
    const known = perDevice.get(id) ?? null;
    if (known === null || known < outcome.at) perDevice.set(id, outcome.at);
  }
  const lastOf = (keywordId: string): Date | null => {
    let oldest: Date | null = null;
    for (const d of wanted) {
      const at = perDevice.get(`${keywordId}|${d}`) ?? null;
      if (at === null) return null;
      if (oldest === null || at.getTime() < oldest.getTime()) oldest = at;
    }
    return oldest;
  };
  const keywords: SelectionKeyword[] = rows.map((k) => ({
    id: k.id,
    createdAt: k.createdAt,
    hasPlace: resolveKeywordPlace(k, site) !== null,
    lastCheckedAt: lastOf(k.id),
  }));
  return { keywordIds: selectKeywordsToRelease(keywords, opts.limit), trackedCount: rows.length };
}

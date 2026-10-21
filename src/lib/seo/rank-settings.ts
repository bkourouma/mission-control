/**
 * Lecture et écriture des réglages communs des écrans Positions dans l'adresse de la page :
 * `?appareil=mobile|ordinateur&lieu=2384&etiquettes=a,b&periode=28d&comparer=1`.
 * PUR : utilisable côté serveur et côté navigateur. Les valeurs inconnues sont ignorées (retour aux défauts).
 */
import { parsePeriodParams } from "@/lib/seo/period";
import { RANK_DEVICE_PARAM_VALUES, RANK_PARAMS, type RankSettingsInput } from "@/lib/seo/rank-metrics-types";
import type { RankDevice } from "@/lib/seo/rank-types";

type SearchInput = URLSearchParams | Record<string, string | string[] | undefined>;

/** Nombre maximal d'étiquettes retenues dans l'adresse. */
export const MAX_RANK_TAGS = 20;

function readParam(search: SearchInput, name: string): string | undefined {
  if (search instanceof URLSearchParams) return search.get(name) ?? undefined;
  const v = search[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Étiquettes en minuscules, sans vide ni doublon, 20 au plus. */
export function normalizeRankTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().toLowerCase();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_RANK_TAGS) break;
  }
  return out;
}

function parseDevice(value: string | undefined): RankDevice | null {
  const v = value?.trim().toLowerCase();
  if (v === RANK_DEVICE_PARAM_VALUES.mobile) return "mobile";
  if (v === RANK_DEVICE_PARAM_VALUES.desktop) return "desktop";
  return null;
}

function parseLocation(value: string | undefined): number | null {
  const v = value?.trim();
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** Lit ?appareil=…&lieu=…&etiquettes=a,b&periode=…&comparer=… (valeurs inconnues ignorées → défauts). */
export function parseRankSettingsInput(search: SearchInput): RankSettingsInput {
  return {
    device: parseDevice(readParam(search, RANK_PARAMS.device)),
    locationCode: parseLocation(readParam(search, RANK_PARAMS.location)),
    period: parsePeriodParams(search),
    tags: normalizeRankTags((readParam(search, RANK_PARAMS.tags) ?? "").split(",")),
  };
}

/**
 * Écrit les réglages dans une COPIE de `base` (autres paramètres conservés, dont `periode` et `comparer` qui ne sont jamais touchés).
 * Une clé absente du `patch` n'est pas modifiée ; `null` (ou une liste d'étiquettes vide) retire le paramètre.
 */
export function withRankSettings(
  base: URLSearchParams | string,
  patch: Partial<Pick<RankSettingsInput, "device" | "locationCode" | "tags">>,
): URLSearchParams {
  const params = new URLSearchParams(typeof base === "string" ? base : base.toString());
  if (patch.device !== undefined) {
    if (patch.device === null) params.delete(RANK_PARAMS.device);
    else params.set(RANK_PARAMS.device, RANK_DEVICE_PARAM_VALUES[patch.device]);
  }
  if (patch.locationCode !== undefined) {
    if (patch.locationCode === null || !Number.isSafeInteger(patch.locationCode) || patch.locationCode < 0) params.delete(RANK_PARAMS.location);
    else params.set(RANK_PARAMS.location, String(patch.locationCode));
  }
  if (patch.tags !== undefined) {
    const tags = patch.tags ? normalizeRankTags(patch.tags) : [];
    if (tags.length === 0) params.delete(RANK_PARAMS.tags);
    else params.set(RANK_PARAMS.tags, tags.join(","));
  }
  return params;
}

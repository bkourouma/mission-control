/**
 * Lecture des paramètres des routes Backlinks. Une valeur invalide donne 400 `invalid_param` avec un message français.
 * `page` et `taille` : entiers à partir de 1 (la taille est ensuite bornée à 100 par le magasin).
 */
import { validateDisavowEntry, validateDisavowNote, type DisavowEntryInput } from "@/lib/seo/backlinks/disavow";
import { BACKLINKS_EXPORT_TYPES, type BacklinksExportType } from "@/lib/seo/backlinks/export";
import type { DiffDirection, DiffGenre, LaunchBody, SortOrder } from "@/lib/seo/backlinks/types";
import { CodedHttpError, type KeywordSite } from "@/lib/seo/keywords-research/route-helpers";

const MAX_QUERY_LENGTH = 200;

const invalid = (message: string) => new CodedHttpError(400, message, "invalid_param");

/** Page maximale acceptée (au-delà : 400). */
export const MAX_PAGE = 10_000;

function intParam(sp: URLSearchParams, name: string, max?: number): number | undefined {
  const raw = sp.get(name);
  if (raw === null || raw === "") return undefined;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < 1) throw invalid(`Le paramètre « ${name} » doit être un entier à partir de 1.`);
  if (max !== undefined && Number(raw) > max) throw invalid(`Le paramètre « ${name} » ne peut pas dépasser ${max}.`);
  return Number(raw);
}

function enumParam<T extends string>(sp: URLSearchParams, name: string, allowed: readonly T[]): T | undefined {
  const raw = sp.get(name);
  if (raw === null || raw === "") return undefined;
  if (!(allowed as readonly string[]).includes(raw)) throw invalid(`Le paramètre « ${name} » doit valoir : ${allowed.join(", ")}.`);
  return raw as T;
}

function requiredEnum<T extends string>(sp: URLSearchParams, name: string, allowed: readonly T[]): T {
  const v = enumParam(sp, name, allowed);
  if (v === undefined) throw invalid(`Le paramètre « ${name} » est obligatoire (${allowed.join(", ")}).`);
  return v;
}

function textParam(sp: URLSearchParams, name: string): string | undefined {
  const raw = sp.get(name)?.trim();
  if (!raw) return undefined;
  if (raw.length > MAX_QUERY_LENGTH) throw invalid(`Le paramètre « ${name} » est trop long (${MAX_QUERY_LENGTH} caractères au plus).`);
  return raw;
}

const ORDERS: readonly SortOrder[] = ["asc", "desc"];

export function pageParams(sp: URLSearchParams) {
  return {
    releve: textParam(sp, "releve"),
    q: textParam(sp, "q"),
    ordre: enumParam(sp, "ordre", ORDERS),
    page: intParam(sp, "page", MAX_PAGE),
    taille: intParam(sp, "taille"),
  };
}

/** `surveiller=oui` : seulement les lignes « à surveiller » (score de spam au-dessus du seuil). `non` ou absent : toutes. */
function watchParam(sp: URLSearchParams): boolean {
  return enumParam(sp, "surveiller", ["oui", "non"] as const) === "oui";
}

export function domainsParams(sp: URLSearchParams) {
  return {
    ...pageParams(sp),
    tri: enumParam(sp, "tri", ["rang", "liens", "premiere-vue", "domaine", "spam"] as const),
    surveiller: watchParam(sp),
  };
}

export function linksParams(sp: URLSearchParams) {
  return {
    ...pageParams(sp),
    tri: enumParam(sp, "tri", ["rang", "source", "premiere-vue", "spam"] as const),
    dofollow: enumParam(sp, "dofollow", ["oui", "non", "tous"] as const),
    surveiller: watchParam(sp),
  };
}

export function diffParams(sp: URLSearchParams): { genre: DiffGenre; sens: DiffDirection; page?: number; taille?: number } {
  return {
    genre: requiredEnum<DiffGenre>(sp, "genre", ["liens", "domaines"]),
    sens: requiredEnum<DiffDirection>(sp, "sens", ["nouveaux", "perdus"]),
    page: intParam(sp, "page", MAX_PAGE),
    taille: intParam(sp, "taille"),
  };
}

export function exportType(sp: URLSearchParams): BacklinksExportType {
  return requiredEnum(sp, "type", BACKLINKS_EXPORT_TYPES);
}

/** Corps `{ maxCostUsd, actualiser? }` de `releve` et `concurrents` (POST). */
export function launchBody(raw: unknown): LaunchBody {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalid("Le corps de la requête doit être un objet JSON.");
  const body = raw as Record<string, unknown>;
  const max = body.maxCostUsd;
  if (typeof max !== "number" || !Number.isFinite(max) || max < 0 || max > 1000) {
    throw invalid("Indiquez le coût accepté (« maxCostUsd », en dollars, entre 0 et 1000).");
  }
  if (body.actualiser !== undefined && typeof body.actualiser !== "boolean") throw invalid("« actualiser » doit être vrai ou faux.");
  return { maxCostUsd: max, actualiser: body.actualiser === true };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Corps `{ type, value, note? }` de l'ajout au désaveu (POST) ; 400 `invalid_param` avec un message français si invalide. */
export function disavowAddBody(raw: unknown, siteDomain: string): DisavowEntryInput {
  if (!isRecord(raw)) throw invalid("Le corps de la requête doit être un objet JSON.");
  const result = validateDisavowEntry({ type: raw.type, value: raw.value, note: raw.note }, { siteDomain });
  if (!result.ok) throw invalid(result.error);
  return result.entry;
}

/** Corps `{ note }` de la modification d'une note (PATCH) : texte, ou null pour l'effacer. */
export function disavowNoteBody(raw: unknown): string | null {
  if (!isRecord(raw) || !("note" in raw)) throw invalid("Indiquez la note (« note », texte ou null).");
  const result = validateDisavowNote(raw.note);
  if (!result.ok) throw invalid(result.error);
  return result.note;
}

/** Refus d'écriture sur un site archivé (409 `site_archived`). */
export function assertWritable(site: Pick<KeywordSite, "archivedAt">): void {
  if (site.archivedAt) {
    throw new CodedHttpError(409, "Ce site est archivé : désarchivez-le pour modifier sa liste de désaveu.", "site_archived");
  }
}

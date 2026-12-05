/**
 * Fin des données Search Console d'un état des lieux : logique PURE (aucun accès base), partagée par le rendu Markdown du rapport
 * (`etat-des-lieux.ts`) et par son écran (`components/seo/autopilote/etat-des-lieux`). Le champ `searchDataEnd` est relu depuis un
 * JSON stocké : il est validé ici, et un ancien rapport qui ne le porte pas donne simplement « rien à dire ».
 */
import { sourceStoppedNote } from "@/lib/seo/data-end";
import { formatDayFr } from "@/lib/seo/period";
import type { IsoDate } from "@/lib/seo/types";

/** Fin de période Search Console validée : dernier jour livré, jours de recul (retard normal), collecte arrêtée. */
export interface SearchDataEnd {
  latest: IsoDate;
  shiftedDays: number;
  stale: boolean;
}

/** Vrai pour un jour AAAA-MM-JJ réel (une valeur abîmée ou injectée est refusée). */
export function isIsoDay(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** `searchDataEnd` du JSON, validé ; null s'il manque (ancien rapport), s'il n'est pas un objet ou s'il n'a pas de dernier jour lisible. */
export function searchDataEndOf(raw: unknown): SearchDataEnd | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as { latest?: unknown; shiftedDays?: unknown; stale?: unknown };
  if (!isIsoDay(r.latest)) return null;
  const shiftedDays = typeof r.shiftedDays === "number" && Number.isFinite(r.shiftedDays) && r.shiftedDays > 0 ? Math.floor(r.shiftedDays) : 0;
  return { latest: r.latest, shiftedDays, stale: r.stale === true };
}

/** Phrase sous la période : collecte arrêtée, ou période reculée au dernier jour livré ; null si la période est la période théorique. */
export function searchDataEndNote(end: SearchDataEnd | null): string | null {
  if (!end) return null;
  if (end.stale) return `${sourceStoppedNote("Search Console", end.latest)} Les clics ne sont pas comparés aux 28 jours d'avant.`;
  if (end.shiftedDays > 0) return `Données Search Console jusqu'au ${formatDayFr(end.latest)} : Google livre ses chiffres avec quelques jours de retard, la période et sa comparaison finissent donc à ce jour.`;
  return null;
}

/**
 * Outils communs du jeu de démonstration SEO : générateur pseudo-aléatoire à graine fixe, dates relatives à « aujourd'hui »
 * (jours UTC au format AAAA-MM-JJ, comme le reste du module SEO), empreintes stables.
 * PUR : aucun accès à la base ni au réseau.
 */
import { createHash } from "node:crypto";

/** Générateur mulberry32 (même algorithme que `src/lib/seo/rank-demo-data.ts`) : même graine = même suite. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Graine dérivée d'un libellé : chaque famille a son propre générateur (modifier l'une ne décale pas les autres). */
export function seedOf(label: string, base = 20261205): number {
  const h = createHash("sha256").update(`${base}:${label}`).digest();
  return h.readUInt32BE(0);
}

export interface Rng {
  next(): number;
  /** Entier dans [min, max] (bornes incluses). */
  int(min: number, max: number): number;
  /** Réel dans [min, max[. */
  range(min: number, max: number): number;
  chance(p: number): boolean;
  pick<T>(list: readonly T[]): T;
  /** Bruit multiplicatif centré sur 1 (± amplitude). */
  noise(amplitude: number): number;
  /** Arrondi stochastique : 2,3 donne 2 ou 3 (3 avec une probabilité de 0,3). */
  roundStochastic(value: number): number;
}

export function rngFor(label: string): Rng {
  const next = mulberry32(seedOf(label));
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    range: (min, max) => min + next() * (max - min),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)]!,
    noise: (amplitude) => 1 + (next() * 2 - 1) * amplitude,
    roundStochastic: (value) => {
      const floor = Math.floor(value);
      return floor + (next() < value - floor ? 1 : 0);
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Dates
// ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** Jour UTC (AAAA-MM-JJ) d'un instant. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

/** Minuit UTC d'un jour AAAA-MM-JJ. */
export const dateOfDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

export const addDays = (day: string, n: number): string => dayOf(new Date(dateOfDay(day).getTime() + n * DAY_MS));

/** Instant décalé de `n` jours (et d'une heure UTC facultative) par rapport au jour de référence. */
export function at(today: string, dayOffset: number, hour = 9, minute = 0): Date {
  return new Date(dateOfDay(today).getTime() + dayOffset * DAY_MS + hour * 3_600_000 + minute * 60_000);
}

/** Nombre de jours entre deux jours (b - a). */
export const daysBetween = (a: string, b: string): number => Math.round((dateOfDay(b).getTime() - dateOfDay(a).getTime()) / DAY_MS);

/** Lundi (AAAA-MM-JJ) de la semaine d'un jour. */
export function mondayOf(day: string): string {
  const dow = dateOfDay(day).getUTCDay(); // 0 = dimanche
  return addDays(day, -((dow + 6) % 7));
}

/** Jour de la semaine ISO : 1 = lundi … 7 = dimanche. */
export const isoWeekday = (day: string): number => ((dateOfDay(day).getUTCDay() + 6) % 7) + 1;

/** Mois AAAA-MM décalé de `n` mois. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Liste des jours de `from` à `to` inclus. */
export function daysFrom(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// ─────────────────────────────────────────────────────────────
// Divers
// ─────────────────────────────────────────────────────────────

/** Empreinte hexadécimale stable (sha256 tronqué). */
export function hexOf(label: string, length = 16): string {
  return createHash("sha256").update(label).digest("hex").slice(0, length);
}

export const round = (value: number, decimals = 0): number => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Découpe une liste en paquets (insertions par lots). */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

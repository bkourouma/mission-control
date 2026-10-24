import type { TextEntry } from "./ports";

export const PREFILTER_MAX_SOURCES = 35;
export interface Prefilter {
  /** Au plus `max` entrées du réservoir (hors `target.id`) partageant le plus de suites de 6 mots avec `target`, celles sans suite commune exclues. */
  pick(target: TextEntry, max?: number): TextEntry[];
}

const SHINGLE = 6;
const WORD_RE = /[\p{L}\p{N}]+/gu;

function words(text: string): string[] {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().match(WORD_RE) ?? [];
}

/** FNV-1a 32 bits d'une chaîne. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Suites distinctes de 6 mots consécutifs, en empreintes. */
function shingleHashes(text: string): Set<number> {
  const w = words(text);
  const out = new Set<number>();
  for (let i = 0; i + SHINGLE <= w.length; i++) out.add(fnv1a(w.slice(i, i + SHINGLE).join(" ")));
  return out;
}

export function createPrefilter(pool: TextEntry[]): Prefilter {
  const hashesByIndex: Set<number>[] = pool.map((e) => shingleHashes(e.text));
  const index = new Map<number, number[]>();
  hashesByIndex.forEach((set, i) => {
    for (const h of set) {
      const list = index.get(h);
      if (list) list.push(i);
      else index.set(h, [i]);
    }
  });
  const indexById = new Map<string, number>();
  pool.forEach((e, i) => {
    if (!indexById.has(e.id)) indexById.set(e.id, i);
  });

  return {
    pick(target, max = PREFILTER_MAX_SOURCES) {
      if (max <= 0) return [];
      // Cible issue du réservoir : réutilise ses empreintes déjà calculées.
      const ti = indexById.get(target.id);
      const own = ti !== undefined && pool[ti] === target ? hashesByIndex[ti] : shingleHashes(target.text);
      if (own.size === 0) return [];
      const counts = new Map<number, number>();
      for (const h of own) {
        const list = index.get(h);
        if (!list) continue;
        for (const i of list) counts.set(i, (counts.get(i) ?? 0) + 1);
      }
      const ranked: { i: number; n: number }[] = [];
      for (const [i, n] of counts) if (pool[i].id !== target.id) ranked.push({ i, n });
      ranked.sort((a, b) => b.n - a.n || a.i - b.i);
      return ranked.slice(0, max).map((r) => pool[r.i]);
    },
  };
}

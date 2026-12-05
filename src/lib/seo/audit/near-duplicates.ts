/**
 * Regroupement des quasi-doublons par empreinte simhash 64 bits (fonctions pures, sans base de données).
 *
 * Principe des tiroirs : on découpe l'empreinte en 4 blocs de 16 bits. Deux empreintes à distance de Hamming <= 3 diffèrent
 * par au plus 3 bits, donc par au plus 3 blocs : au moins un des 4 blocs est IDENTIQUE. On range donc les empreintes
 * distinctes dans 4 index (un par bloc) et on ne compare que les empreintes qui partagent un bloc, jamais toutes les paires.
 * Pour une distance maximale > 3 le principe ne garantit plus rien : elle est ramenée à 3 (NEAR_DUPLICATE_MAX_DISTANCE).
 *
 * Borne des seaux (MAX_BUCKET_VALUES) : un bloc partagé par un très grand nombre d'empreintes distinctes (pages quasi vides,
 * gabarits très proches) ferait exploser les comparaisons. Un seau est donc limité à 400 empreintes distinctes (dans l'ordre
 * alphabétique des empreintes, donc de façon déterministe) : au pire, une paire dont AUCUN des 4 blocs communs ne tient dans
 * un seau retenu n'est pas comparée (quasi-doublon manqué, jamais de faux quasi-doublon). Coût maximal : 4 x 400 comparaisons
 * par empreinte distincte.
 *
 * Un doublon EXACT (même contentHash non nul) n'est jamais une jumelle : le contrôle `content-duplicate` s'en charge.
 * Plusieurs pages peuvent partager la même empreinte avec des contentHash différents (distance 0) : ce sont des jumelles.
 */
import { isSimhash, simhashBands } from "./simhash";
import type { NearDuplicateFact } from "./checks-logic-types";

export const NEAR_DUPLICATE_MAX_DISTANCE = 3;
export const MAX_BUCKET_VALUES = 400;

export type NearDuplicateItem = { id: number; url: string; simhash: string; contentHash: string | null };

type Group = {
  simhash: string;
  items: NearDuplicateItem[]; // triés par adresse croissante
  sameHash: Map<string, number>; // contentHash non nul -> nombre de pages du groupe
  hi: number; // 32 premiers bits (comparaison rapide, sans reparser le texte)
  lo: number; // 32 derniers bits
};

function popcount32(n: number): number {
  let v = n >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

/**
 * Jumelle de chaque page qui en a une : Map identifiant de page -> { twinUrl, distance, similarPages }.
 * Jumelle = page de distance minimale (<= maxDistance), à égalité l'adresse la plus petite ; similarPages = nombre de pages
 * proches (jumelle comprise), celles au même contentHash que la page et la page elle-même exclues.
 * Les éléments dont l'empreinte est invalide sont ignorés.
 */
export function findNearDuplicates(items: readonly NearDuplicateItem[], maxDistance: number = NEAR_DUPLICATE_MAX_DISTANCE): Map<number, NearDuplicateFact> {
  const result = new Map<number, NearDuplicateFact>();
  const limit = Math.max(0, Math.min(NEAR_DUPLICATE_MAX_DISTANCE, Math.floor(Number.isFinite(maxDistance) ? maxDistance : NEAR_DUPLICATE_MAX_DISTANCE)));

  // 1. Groupes d'empreintes identiques.
  const byHash = new Map<string, Group>();
  for (const it of items) {
    if (!isSimhash(it.simhash)) continue;
    let g = byHash.get(it.simhash);
    if (!g) {
      g = { simhash: it.simhash, items: [], sameHash: new Map(), hi: parseInt(it.simhash.slice(0, 8), 16) | 0, lo: parseInt(it.simhash.slice(8), 16) | 0 };
      byHash.set(it.simhash, g);
    }
    g.items.push(it);
    if (it.contentHash) g.sameHash.set(it.contentHash, (g.sameHash.get(it.contentHash) ?? 0) + 1);
  }
  const groups = [...byHash.values()].sort((a, b) => (a.simhash < b.simhash ? -1 : a.simhash > b.simhash ? 1 : 0));
  for (const g of groups) g.items.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : a.id - b.id));

  // 2. Index par bloc de 16 bits (seaux bornés).
  const buckets: Map<string, number[]>[] = [new Map(), new Map(), new Map(), new Map()];
  groups.forEach((g, gi) => {
    simhashBands(g.simhash).forEach((band, b) => {
      let list = buckets[b].get(band);
      if (!list) {
        list = [];
        buckets[b].set(band, list);
      }
      if (list.length < MAX_BUCKET_VALUES) list.push(gi);
    });
  });

  // 3. Groupes voisins (distance <= limit), liens posés dans les deux sens (le seau borné peut ne pas contenir le groupe qui cherche).
  const neighbors: Map<number, number>[] = groups.map(() => new Map());
  groups.forEach((g, gi) => {
    simhashBands(g.simhash).forEach((band, b) => {
      for (const gj of buckets[b].get(band) ?? []) {
        if (gj === gi || neighbors[gi].has(gj)) continue;
        const o = groups[gj];
        const d = popcount32(g.hi ^ o.hi) + popcount32(g.lo ^ o.lo);
        if (d <= limit) {
          neighbors[gi].set(gj, d);
          neighbors[gj].set(gi, d);
        }
      }
    });
  });

  // 4. Jumelle de chaque page : groupes candidats (le sien à distance 0, puis ses voisins) par distance croissante.
  groups.forEach((g, gi) => {
    const candidates: { gj: number; d: number }[] = [{ gj: gi, d: 0 }];
    for (const [gj, d] of neighbors[gi]) candidates.push({ gj, d });
    candidates.sort((a, b) => a.d - b.d || (groups[a.gj].simhash < groups[b.gj].simhash ? -1 : 1));
    for (const it of g.items) {
      let twin: { url: string; d: number } | null = null;
      let similar = 0;
      for (const { gj, d } of candidates) {
        const cg = groups[gj];
        const sameHashCount = it.contentHash ? (cg.sameHash.get(it.contentHash) ?? 0) : 0;
        // Pages du groupe retenues : sans celles au même contentHash que la page ; dans son propre groupe, sans la page elle-même si elle n'a pas de contentHash.
        const kept = cg.items.length - sameHashCount - (gj === gi && !it.contentHash ? 1 : 0);
        if (kept <= 0) continue;
        similar += kept;
        // Les groupes arrivent par distance croissante : la jumelle est la première trouvée, ou, à distance égale, l'adresse la plus petite.
        if (!twin || (d === twin.d && cg.items.length > 0)) {
          const first = cg.items.find((o) => o.id !== it.id && !(it.contentHash && o.contentHash === it.contentHash));
          if (first && (!twin || first.url < twin.url)) twin = { url: first.url, d };
        }
      }
      if (twin && similar > 0) result.set(it.id, { twinUrl: twin.url, distance: twin.d, similarPages: similar });
    }
  });
  return result;
}

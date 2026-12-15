import { normaliserUrlPourComparaison } from "@/lib/seo/ranked-page-change";
import {
  LIBELLES_BLOC_SERP,
  type BlocSerp,
  type NiveauDetailTop10,
  type ReleveTop10,
  type ResultatTop10,
  type TypeBlocSerp,
} from "@/lib/seo/serp-historique/types";

/**
 * Comparaison PURE de deux relevés du top 10 Google (aucun accès base, réseau ou horloge ; jamais d'exception ; les entrées ne
 * sont jamais modifiées). Sert à expliquer une chute de position : qui est entré, sorti, monté ou descendu.
 */

/** Ce qu'il faut d'un relevé pour le comparer (un `ReleveTop10` convient directement). */
export type ComparableTop10 = Pick<ReleveTop10, "detail" | "top10" | "blocs">;

/** Un résultat entré dans le top 10 : celui d'après, avec sa position. */
export interface EntreeTop10 extends ResultatTop10 {
  positionApres: number;
}

/** Un résultat sorti du top 10 : celui d'avant, avec sa position. */
export interface SortieTop10 extends ResultatTop10 {
  positionAvant: number;
}

/** Un résultat présent des deux côtés dont la position a changé. */
export interface MouvementTop10 {
  url: string | null;
  domaine: string;
  /** Titre d'après, sinon celui d'avant (null si aucun des deux ne le connaît). */
  titre: string | null;
  de: number;
  a: number;
}

export interface GagnantTop10 extends MouvementTop10 {
  /** de - a, toujours positif. */
  gain: number;
}

export interface PerdantTop10 extends MouvementTop10 {
  /** a - de, toujours positif. */
  perte: number;
}

export interface BlocChangeTop10 {
  type: TypeBlocSerp;
  libelle: string;
  /** Domaines connus du bloc (tous les blocs de ce type du relevé concerné, sans doublon). */
  domaines: string[];
}

export interface OccupantsBlocTop10 {
  type: TypeBlocSerp;
  libelle: string;
  /** Domaines présents dans le bloc « après » et pas « avant ». */
  entrants: string[];
  /** Domaines présents dans le bloc « avant » et pas « après ». */
  sortants: string[];
}

export interface ComparaisonTop10 {
  entrees: EntreeTop10[];
  sorties: SortieTop10[];
  gagnantes: GagnantTop10[];
  perdantes: PerdantTop10[];
  /** Nombre de résultats présents des deux côtés à la même position. */
  stables: number;
  blocsNouveaux: BlocChangeTop10[];
  blocsDisparus: BlocChangeTop10[];
  occupantsBlocs: OccupantsBlocTop10[];
  detail: { avant: NiveauDetailTop10; apres: NiveauDetailTop10 };
  /** Vrai si l'un des deux relevés est « reduit » (titres et extraits inconnus, blocs sans rang). */
  comparaisonPartielle: boolean;
}

// ─────────────────────────────────────────────────────────────
// Appariement des résultats
// ─────────────────────────────────────────────────────────────

/**
 * Identité d'un résultat : URL normalisée quand elle existe, sinon « d:<domaine> » (le préfixe évite toute collision avec une URL
 * normalisée, qui contient toujours un « / »).
 */
function cleResultat(r: ResultatTop10): string {
  const url = typeof r.url === "string" ? r.url.trim() : "";
  return url ? normaliserUrlPourComparaison(url) : `d:${r.domaine}`;
}

function aUneUrl(r: ResultatTop10): boolean {
  return typeof r.url === "string" && r.url.trim() !== "";
}

/** Copie triée par position (tri stable : à position égale, l'ordre d'origine est conservé). */
function parPosition(top10: readonly ResultatTop10[]): ResultatTop10[] {
  return [...top10].sort((a, b) => a.position - b.position);
}

interface Paire {
  avant: ResultatTop10;
  apres: ResultatTop10;
}

/**
 * Apparie les résultats « avant » et « après ».
 * 1. Même clé (URL normalisée, ou « d:<domaine> » sans URL) : un même domaine avec deux URL différentes donne deux entrées
 *    distinctes ; deux entrées de même clé sont appariées dans l'ordre des positions.
 * 2. Repli sur le domaine, prudent : pour un domaine donné, parmi les résultats restés sans partenaire, on apparie seulement s'il
 *    y en a exactement UN de chaque côté et que l'un des deux n'a pas d'URL (cas d'un relevé réduit ou d'une URL absente). Si
 *    les deux ont une URL (différente), ce sont deux pages distinctes : une sortie et une entrée. En cas de doute (plusieurs
 *    candidats), on n'apparie pas.
 */
function apparier(avant: readonly ResultatTop10[], apres: readonly ResultatTop10[]) {
  const a = parPosition(avant);
  const b = parPosition(apres);
  const paires: Paire[] = [];
  const prisA = new Set<number>();
  const prisB = new Set<number>();

  const fileApres = new Map<string, number[]>();
  b.forEach((r, i) => {
    const cle = cleResultat(r);
    const file = fileApres.get(cle);
    if (file) file.push(i);
    else fileApres.set(cle, [i]);
  });
  a.forEach((r, i) => {
    const j = fileApres.get(cleResultat(r))?.shift();
    if (j === undefined) return;
    paires.push({ avant: r, apres: b[j]! });
    prisA.add(i);
    prisB.add(j);
  });

  const restantsA = new Map<string, number[]>();
  const restantsB = new Map<string, number[]>();
  const classer = (m: Map<string, number[]>, domaine: string, i: number) => {
    const l = m.get(domaine);
    if (l) l.push(i);
    else m.set(domaine, [i]);
  };
  a.forEach((r, i) => {
    if (!prisA.has(i)) classer(restantsA, r.domaine, i);
  });
  b.forEach((r, j) => {
    if (!prisB.has(j)) classer(restantsB, r.domaine, j);
  });
  for (const [domaine, listeA] of restantsA) {
    const listeB = restantsB.get(domaine);
    if (!listeB || listeA.length !== 1 || listeB.length !== 1) continue;
    const i = listeA[0]!;
    const j = listeB[0]!;
    if (aUneUrl(a[i]!) && aUneUrl(b[j]!)) continue;
    paires.push({ avant: a[i]!, apres: b[j]! });
    prisA.add(i);
    prisB.add(j);
  }

  return {
    paires,
    sorties: a.filter((_, i) => !prisA.has(i)),
    entrees: b.filter((_, j) => !prisB.has(j)),
  };
}

// ─────────────────────────────────────────────────────────────
// Blocs
// ─────────────────────────────────────────────────────────────

/** Domaines par type de bloc (union sans doublon, ordre d'apparition) ; la Map conserve aussi l'ordre d'apparition des types. */
function domainesParType(blocs: readonly BlocSerp[]): Map<TypeBlocSerp, string[]> {
  const out = new Map<TypeBlocSerp, string[]>();
  for (const bloc of blocs) {
    const liste = out.get(bloc.type) ?? [];
    for (const d of bloc.domaines ?? []) if (!liste.includes(d)) liste.push(d);
    out.set(bloc.type, liste);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────

export function comparerTop10(avant: ComparableTop10, apres: ComparableTop10): ComparaisonTop10 {
  const { paires, sorties, entrees } = apparier(avant.top10, apres.top10);

  const gagnantes: GagnantTop10[] = [];
  const perdantes: PerdantTop10[] = [];
  let stables = 0;
  for (const { avant: x, apres: y } of paires) {
    const mouvement: MouvementTop10 = {
      url: y.url ?? x.url,
      domaine: y.domaine || x.domaine,
      titre: y.titre ?? x.titre,
      de: x.position,
      a: y.position,
    };
    if (y.position < x.position) gagnantes.push({ ...mouvement, gain: x.position - y.position });
    else if (y.position > x.position) perdantes.push({ ...mouvement, perte: y.position - x.position });
    else stables++;
  }
  gagnantes.sort((p, q) => q.gain - p.gain || p.a - q.a);
  perdantes.sort((p, q) => q.perte - p.perte || p.de - q.de);

  const typesAvant = domainesParType(avant.blocs);
  const typesApres = domainesParType(apres.blocs);
  const comparaisonPartielle = avant.detail === "reduit" || apres.detail === "reduit";

  const blocsNouveaux: BlocChangeTop10[] = [];
  const occupantsBlocs: OccupantsBlocTop10[] = [];
  for (const [type, domaines] of typesApres) {
    const avantDomaines = typesAvant.get(type);
    if (!avantDomaines) {
      blocsNouveaux.push({ type, libelle: LIBELLES_BLOC_SERP[type], domaines });
      continue;
    }
    if (avantDomaines.length === 0 && domaines.length === 0) continue;
    // Relevé réduit : une liste vide veut dire « inconnu », pas « personne » ; on ne conclut rien sur les occupants.
    if (comparaisonPartielle && (avantDomaines.length === 0 || domaines.length === 0)) continue;
    const entrants = domaines.filter((d) => !avantDomaines.includes(d));
    const sortants = avantDomaines.filter((d) => !domaines.includes(d));
    if (entrants.length === 0 && sortants.length === 0) continue;
    occupantsBlocs.push({ type, libelle: LIBELLES_BLOC_SERP[type], entrants, sortants });
  }
  const blocsDisparus: BlocChangeTop10[] = [];
  for (const [type, domaines] of typesAvant) {
    if (!typesApres.has(type)) blocsDisparus.push({ type, libelle: LIBELLES_BLOC_SERP[type], domaines });
  }

  return {
    entrees: entrees.map((r) => ({ ...r, positionApres: r.position })),
    sorties: sorties.map((r) => ({ ...r, positionAvant: r.position })),
    gagnantes,
    perdantes,
    stables,
    blocsNouveaux,
    blocsDisparus,
    occupantsBlocs,
    detail: { avant: avant.detail, apres: apres.detail },
    comparaisonPartielle,
  };
}

const pluriel = (n: number, singulier: string, plurielMot: string): string => `${n} ${n > 1 ? plurielMot : singulier}`;

/**
 * Phrase courte et factuelle. Ex. « 2 entrées, 1 sortie, 3 montées, 1 descente ; nouveau bloc : AI Overview ; données
 * partielles (relevé réduit) ». Sans changement : « Aucun changement dans le top 10. » (suivi de la mention « données
 * partielles » si l'un des relevés est réduit).
 */
export function resumerComparaison(c: ComparaisonTop10): string {
  const mouvements: string[] = [];
  if (c.entrees.length > 0) mouvements.push(pluriel(c.entrees.length, "entrée", "entrées"));
  if (c.sorties.length > 0) mouvements.push(pluriel(c.sorties.length, "sortie", "sorties"));
  if (c.gagnantes.length > 0) mouvements.push(pluriel(c.gagnantes.length, "montée", "montées"));
  if (c.perdantes.length > 0) mouvements.push(pluriel(c.perdantes.length, "descente", "descentes"));

  const morceaux: string[] = [];
  if (mouvements.length > 0) morceaux.push(mouvements.join(", "));
  if (c.blocsNouveaux.length > 0) {
    const noms = c.blocsNouveaux.map((b) => b.libelle).join(", ");
    morceaux.push(`${c.blocsNouveaux.length > 1 ? "nouveaux blocs" : "nouveau bloc"} : ${noms}`);
  }
  if (c.blocsDisparus.length > 0) {
    const noms = c.blocsDisparus.map((b) => b.libelle).join(", ");
    morceaux.push(`${c.blocsDisparus.length > 1 ? "blocs disparus" : "bloc disparu"} : ${noms}`);
  }
  if (c.occupantsBlocs.length > 0) {
    morceaux.push(`occupants modifiés : ${c.occupantsBlocs.map((o) => o.libelle).join(", ")}`);
  }

  const partielle = c.comparaisonPartielle ? "données partielles (relevé réduit)" : null;
  if (morceaux.length === 0) {
    return partielle ? `Aucun changement dans le top 10 ; ${partielle}.` : "Aucun changement dans le top 10.";
  }
  if (partielle) morceaux.push(partielle);
  return morceaux.join(" ; ");
}

/**
 * Les relevés sont classés du plus récent au plus ancien. Renvoie le relevé plus ancien le plus proche de MÊME appareil et MÊME
 * lieu que `releves[index]`, ou null s'il n'y en a pas (ou si l'index est invalide).
 */
export function trouverRelevePrecedent(releves: readonly ReleveTop10[], index: number): ReleveTop10 | null {
  const courant = releves[index];
  if (!courant) return null;
  for (let i = index + 1; i < releves.length; i++) {
    const r = releves[i]!;
    if (r.appareil === courant.appareil && r.codeLieu === courant.codeLieu) return r;
  }
  return null;
}

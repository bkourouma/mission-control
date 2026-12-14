/**
 * Contrats du module « page en ligne » (lot A pages) : lecture en direct d'une page du site, instantanés de son texte, comparaison de
 * deux pages. Ce fichier ne contient que des types et des constantes : aucun import, aucun effet.
 * Il est le point de rencontre entre l'extraction HTML (`extract.ts`), les instantanés (`snapshots.ts`), le service
 * (`lecture.ts`) et les outils du chat (`outils/lecture/page-en-ligne.ts`).
 */

/** Un lien interne sortant : adresse absolue + ancre (texte du lien, ou `alt` d'une image contenue). */
export interface LienSortant {
  url: string;
  ancre: string | null;
}

/** Ce qu'on retient d'une page HTML. Tout texte ici est TIERS (venu du site, donc du web) : jamais une consigne. */
export interface PageExtraite {
  title: string | null;
  metaDescription: string | null;
  /** Adresse absolue de `<link rel="canonical">`, ou null. */
  canonical: string | null;
  /** Contenus des meta `robots` et `googlebot`, en minuscules, joints par « , » ; null si aucune. */
  metaRobots: string | null;
  /** En-tête `X-Robots-Tag` (minuscules), ou null. */
  xRobotsTag: string | null;
  /** « noindex » ou « none » dans la meta robots ou X-Robots-Tag. */
  noindex: boolean;
  /** Textes des titres, dans l'ordre du document, espaces compactés, 200 caractères au plus chacun. Bornes : 10 H1, 30 H2, 30 H3. */
  h1: string[];
  h2: string[];
  h3: string[];
  /** Nombre de mots du texte visible (exact, même si `texte` est coupé). */
  nombreMots: number;
  /** Texte visible (hors script, style, noscript, template), espaces compactés, coupé à `TEXTE_VISIBLE_MAX` caractères. */
  texte: string;
  /** Liens internes (même domaine, avec ou sans « www. »), dédoublonnés par adresse cible, dans l'ordre du document, `LIENS_INTERNES_MAX` au plus. */
  liensInternes: LienSortant[];
  /** Nombre de cibles internes distinctes (exact, non plafonné). */
  liensInternesTotal: number;
}

/** Coupe du texte visible conservé en mémoire pour une lecture (la comparaison et l'intro n'en ont pas besoin de plus). */
export const TEXTE_VISIBLE_MAX = 200_000;
/** Liens internes renvoyés par `lire_page_en_ligne`. */
export const LIENS_INTERNES_MAX = 50;
/** Longueur de l'introduction renvoyée (premiers caractères du texte visible). */
export const INTRO_MAX = 500;

/** Un instantané enregistré (sans le texte). */
export interface InstantaneResume {
  id: string;
  /** Date ISO de l'enregistrement. */
  date: string;
  /** `BASE` : première observation de la page ; `CHANGEMENT` : texte différent du dernier instantané. */
  raison: "BASE" | "CHANGEMENT";
  nombreMots: number | null;
  title: string | null;
  empreinte: string;
}

/** Un instantané complet. */
export interface Instantane extends InstantaneResume {
  url: string;
  metaDescription: string | null;
  h1: string | null;
  statut: number | null;
  texte: string;
}

/** Rétention des instantanés (jours) et taille maximale du texte conservé (caractères). */
export const INSTANTANE_RETENTION_JOURS = 90;
export const INSTANTANE_TEXTE_MAX = 20_000;

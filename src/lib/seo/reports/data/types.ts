/**
 * Données prêtes à dessiner d'un rapport : ce que les fonctions de résolution (une par source, dans ce dossier) renvoient
 * pour chaque bloc de `../types.ts`, et ce que le rendu HTML (`../render/`) consomme. TypeScript pur, sans accès à la base.
 *
 * Règles communes :
 *  - une période est un intervalle de jours AAAA-MM-JJ, bornes incluses ;
 *  - une absence de donnée n'est jamais une erreur : le bloc garde sa forme (listes vides, valeurs nulles) et `note` explique
 *    pourquoi en français (« Aucune donnée Search Console sur cette période. ») ;
 *  - aucune donnée n'est inventée : une mesure inconnue vaut `null`, jamais 0.
 */
import type { MeasureUnit, ReportPeriod, ReportSource } from "../types";

/** Contexte de résolution d'un rapport. */
export interface ResolveContext {
  siteId: string;
  /** Période du rapport. Un bloc peut en choisir une plus étroite (`blockPeriod`). */
  period: ReportPeriod;
  /** Instant de production : sert aux états « en ce moment » (alertes ouvertes, tâches en retard). */
  now: Date;
  /** État partagé par les blocs d'un même rapport (fin de données annoncée une fois par source) ; posé par `resolveReportBlocks`. */
  dataEnd?: DataEndState;
}

/** Ce que les blocs d'un même rapport partagent à propos de la fin des données (voir `./data-end.ts`). */
export interface DataEndState {
  /** Phrases déjà affichées, par source. */
  announced: Set<string>;
  /** Lectures partagées (dernier jour livré, couverture GA4), faites une seule fois par rapport ; une lecture en échec n'y reste pas. */
  cache: Map<string, Promise<unknown>>;
}

/** Description d'une mesure telle qu'elle s'affiche (libellé, unité, sens). */
export interface ResolvedColumn {
  measure: string;
  label: string;
  unit: MeasureUnit;
  lowerIsBetter: boolean;
}

/** Variation entre la période et la période précédente. */
export interface Change {
  /** Écart absolu (courant − précédent). */
  abs: number;
  /** Écart relatif en fraction (0,12 = +12 %), null quand la valeur précédente est nulle. */
  pct: number | null;
  direction: "up" | "down" | "flat";
  /** Vrai si la variation est une amélioration (tient compte de `lowerIsBetter`), null quand elle est nulle. */
  good: boolean | null;
}

interface ResolvedDataBase {
  id: string;
  title: string;
  source: ReportSource;
  /** Période effectivement lue pour ce bloc. */
  period: ReportPeriod;
  /** Période de comparaison, null quand le bloc n'en demande pas. */
  previousPeriod: ReportPeriod | null;
  /** Explication à afficher quand il n'y a rien à montrer (ou quand les données sont partielles), sinon null. */
  note: string | null;
  /**
   * Fin de données de Google (Search Console, GA4) : présent seulement quand la fenêtre du bloc a été décalée vers le dernier jour
   * livré ou que la collecte est arrêtée ; ABSENT (aucune clé) quand les données sont à jour.
   */
  dataEnd?: ResolvedDataEnd;
}

export interface ResolvedDataEnd {
  /** Dernier jour réellement livré par la source (AAAA-MM-JJ). */
  day: string;
  /** Collecte arrêtée (plus de 3 jours) : la période n'a pas été décalée. */
  stale: boolean;
  /** Phrase de fin de données telle qu'affichée dans le rapport. */
  phrase: string;
}

export interface ResolvedMetric extends ResolvedDataBase {
  type: "metric";
  column: ResolvedColumn;
  value: number | null;
  /** Valeur de la période précédente, null sans comparaison demandée ou sans donnée. */
  previous: number | null;
  change: Change | null;
}

export interface ResolvedTable extends ResolvedDataBase {
  type: "table";
  dimension: { id: string; label: string };
  columns: ResolvedColumn[];
  /** Lignes déjà triées et limitées. `values` suit l'ordre de `columns`. */
  rows: Array<{ label: string; values: Array<number | null> }>;
}

export interface ResolvedSeriesPoint {
  /** Jour (AAAA-MM-JJ) ou début de semaine pour les sources hebdomadaires. */
  date: string;
  value: number | null;
}

export interface ResolvedLine extends ResolvedDataBase {
  type: "line";
  series: Array<{
    column: ResolvedColumn;
    points: ResolvedSeriesPoint[];
    /** Points de la période précédente, alignés par position sur `points`, null sans comparaison. */
    previousPoints: ResolvedSeriesPoint[] | null;
  }>;
}

export interface ResolvedBar extends ResolvedDataBase {
  type: "bar";
  column: ResolvedColumn;
  dimension: { id: string; label: string };
  /** Les plus grandes valeurs d'abord. */
  items: Array<{ label: string; value: number }>;
}

export interface ResolvedDonut extends ResolvedDataBase {
  type: "donut";
  column: ResolvedColumn;
  dimension: { id: string; label: string };
  /** Parts, les plus grandes d'abord ; le reste est regroupé dans « Autres » en dernier. */
  items: Array<{ label: string; value: number }>;
  total: number;
}

export type ResolvedDataBlock = ResolvedMetric | ResolvedTable | ResolvedLine | ResolvedBar | ResolvedDonut;

export interface ResolvedHeading {
  type: "heading";
  id: string;
  text: string;
  level: 1 | 2 | 3;
}

export interface ResolvedText {
  type: "text";
  id: string;
  text: string;
}

export interface ResolvedImage {
  type: "image";
  id: string;
  alt: string;
  origin: "branding_logo" | "upload";
  /** Contenu d'une image ajoutée (PNG ou JPEG en base64) ; null pour le logo de la structure, que le rendu lit dans le branding. */
  mime: "image/png" | "image/jpeg" | null;
  data: string | null;
}

export type ResolvedBlock = ResolvedDataBlock | ResolvedHeading | ResolvedText | ResolvedImage;

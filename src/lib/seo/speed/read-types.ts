/**
 * Types de lecture des mesures PageSpeed pour les écrans et les routes GET (TypeScript pur, sans clé d'API).
 */
import type { CruxScope, PageSpeedReading, SpeedDevice, SpeedOverview, VitalRating } from "../audit/types-speed";
import type { PagespeedKeyState } from "./types";

/** D'où vient la note résumée d'une page : les vrais visiteurs (CrUX) ou le laboratoire (Lighthouse). */
export type RatingSource = "crux" | "lab";

/** Notes par indicateur (null quand la valeur manque). LCP, INP et CLS viennent de CrUX ; TBT et note de performance du laboratoire. */
export type ReadingVitals = {
  lcp: VitalRating | null;
  inp: VitalRating | null;
  cls: VitalRating | null;
  tbt: VitalRating | null;
  labScore: VitalRating | null;
};

export type ReadingRating = {
  /** Note résumée : pire note CrUX disponible ; sans CrUX, note de laboratoire ; sinon null. */
  rating: VitalRating | null;
  source: RatingSource | null;
  /** Note de laboratoire à part (note de performance 0-100). */
  labRating: VitalRating | null;
  vitals: ReadingVitals;
};

/** Note résumée d'une page sur un appareil, avec la portée des données CrUX. */
export type SpeedPageRating = {
  url: string;
  device: SpeedDevice;
  isHome: boolean;
  rating: VitalRating | null;
  ratingSource: RatingSource | null;
  labRating: VitalRating | null;
  cruxScope: CruxScope | null;
};

export type SpeedDistribution = { good: number; needsImprovement: number; poor: number; unknown: number };

export type SpeedDeviceStats = {
  measuredPages: number;
  averageLabScore: number | null; // moyenne des notes de laboratoire (1 décimale)
  distribution: SpeedDistribution;
  goodShare: number | null; // 0..1, sur les pages notées ; null si aucune
};

export type SpeedSummary = {
  siteId: string;
  /** Les recommandations ne sont pas incluses ici (voir `getSpeedDetail`) : `recommendations` est vide dans cette vue. */
  overview: SpeedOverview;
  devices: Record<SpeedDevice, SpeedDeviceStats>;
  perPage: SpeedPageRating[];
  lastMeasuredAt: string | null; // ISO
  keyState: PagespeedKeyState;
  running: boolean;
};

export type SpeedHistoryPoint = {
  date: string; // AAAA-MM-JJ
  labScore: number | null;
  labLcpMs: number | null;
  labCls: number | null;
  labTbtMs: number | null;
  cruxLcpMs: number | null;
  cruxInpMs: number | null;
  cruxCls: number | null;
  error: string | null;
};

export type SpeedHistory = Record<SpeedDevice, SpeedHistoryPoint[]>;

/** Réponse de la route d'une page : historique (un ou deux appareils) et détail (si un appareil est demandé). */
export type SpeedPageDetail = {
  url: string;
  history: Partial<SpeedHistory>;
  detail: PageSpeedReading | null;
};

/** Bloc « Vitesse » du tableau de bord : l'accueil sur mobile. */
export type HomeSpeedCompact = {
  siteId: string;
  date: string;
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  scope: CruxScope | null;
  labScore: number | null;
  rating: VitalRating | null;
  ratingSource: RatingSource | null;
  error: string | null;
};

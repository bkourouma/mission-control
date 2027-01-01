/**
 * Contrat des tableaux de bord (F7) : types partagés entre la logique serveur (`dashboard.ts`), la page
 * « Projets » (`/seo`), la vue d'ensemble d'un site (`/seo/[siteId]`) et les composants `src/components/seo/dashboard/**`.
 * PUR : aucun import de Prisma ni de Node, utilisable côté navigateur. Dates « jour » = textes AAAA-MM-JJ.
 */
import type { AlertSeverity, SeoAlertKind } from "@/lib/seo/alerts/types";
import type { HealthBand } from "@/lib/seo/audit/types";
import type { CruxScope, VitalRating } from "@/lib/seo/audit/types-speed";
import type { RankDevice } from "@/lib/seo/rank-types";
import type { IsoDate } from "@/lib/seo/types";

/** Bloc « Trafic organique » d'une carte : clics Search Console sur 28 jours et variation vs les 28 jours d'avant. */
export type TrafficBlock =
  /** Aucune propriété Search Console renseignée pour ce site. */
  | { state: "NO_PROPERTY" }
  /** Propriété renseignée, mais aucune donnée importée sur la période (collecte à venir ou site archivé). */
  | { state: "NO_DATA" }
  | {
      state: "OK";
      /** Clics des 28 derniers jours (jusqu'à avant-hier, décalage Google). */
      clicks: number;
      /** Clics des 28 jours précédents ; null si cette période n'a aucune donnée. */
      previousClicks: number | null;
      /** Variation relative (0,12 = +12 %) ; null si la période précédente est absente, nulle, ou si l'une des deux périodes est partielle. */
      change: number | null;
      /** Une valeur de clics par jour, du plus ancien au plus récent (jours inconnus = null pour ne pas feindre un zéro). */
      sparkline: (number | null)[];
      /** Nombre de jours couverts sur la période courante (sur 28). */
      coverageDays: number;
      /** Nombre de jours couverts sur la période précédente (sur 28). */
      previousCoverageDays: number;
      /** Vrai si la période courante ne couvre pas l'intégralité des 28 jours. */
      isPartial: boolean;
      /** Date de début de la période courante (AAAA-MM-JJ). */
      startDate?: string;
      /** Date de fin de la période courante (AAAA-MM-JJ). */
      endDate?: string;
    };

/**
 * Bloc « Visibilité et positions » (relevés hebdomadaires SeoRankCheck, rattachés au site par `Site.id` / `SeoKeyword.seoSiteId`).
 * Le résumé d'un site est le même sur la page « Projets » et dans la vue d'ensemble.
 */
export type VisibilityBlock =
  /** Aucun mot-clé suivi (statut TRACKED). */
  | { state: "NO_KEYWORDS" }
  /** Des mots-clés suivis, mais aucun relevé n'a encore eu lieu. */
  | { state: "NO_CHECK"; tracked: number }
  /** La dernière semaine relevée n'a mesuré aucun mot-clé : aucun chiffre, seulement le nombre et l'historique mesuré. */
  | { state: "NOT_MEASURED"; tracked: number; excludedCount: number; sparkline: number[]; lastCheckAt: string }
  | {
      state: "OK";
      /** Mots-clés suivis. */
      tracked: number;
      /** Parmi eux, ceux qui ont déjà au moins un relevé (appareil du résumé). */
      checked: number;
      /** Part de visibilité en % (0..100, une décimale) à la dernière semaine relevée. */
      visibility: number;
      /** Écart de visibilité en points vs la semaine précédente ; null si pas de semaine précédente. */
      change: number | null;
      /** Mots-clés dont la dernière position du site est dans le top 3 / dans le top 10. */
      top3: number;
      top10: number;
      /** Position moyenne (non classé = 100) ; null si inconnue. */
      averagePosition: number | null;
      /** Position moyenne des seuls mots-clés classés (exclut les non-classés / hors top 100). */
      observedAveragePosition?: number | null;
      /** Nombre de mots-clés non classés / hors top 100. */
      unrankedCount?: number;
      excludedCount?: number;
      /** Trafic estimé mensuel (visites) ; null si inconnu. */
      estimatedTraffic: number | null;
      /** Part de visibilité semaine par semaine (12 semaines au plus), du plus ancien au plus récent. */
      sparkline: number[];
      /** Appareil sur lequel le résumé est calculé. */
      device: RankDevice | null;
      /** Lundi de la dernière semaine relevée (ISO complet, minuit UTC). */
      lastCheckAt: string;
    };

/**
 * Bloc « Vitesse » : l'accueil du site mesuré avec PageSpeed Insights sur mobile (dernière mesure, même en échec).
 * Source : `getHomeSpeedCompactBatch` (lecture groupée) et l'état de la clé PageSpeed.
 */
export type SpeedBlock =
  /** Clé PageSpeed absente et aucune mesure. */
  | { state: "NO_KEY" }
  /** Pas encore mesuré. */
  | { state: "NO_DATA" }
  /** La dernière mesure de l'accueil a échoué (message en français, sans clé). */
  | { state: "FAILED"; message: string }
  | {
      state: "OK";
      /** Jour de la mesure (AAAA-MM-JJ). */
      date: string;
      /** Note résumée : pire note des vrais visiteurs (CrUX) ou, à défaut, note de laboratoire. */
      rating: VitalRating | null;
      ratingSource: "crux" | "lab" | null;
      /** Note de performance du laboratoire (0-100). */
      labScore: number | null;
      lcpMs: number | null;
      inpMs: number | null;
      cls: number | null;
      /** Portée des données CrUX : la page ou le site entier (origine). */
      scope: CruxScope | null;
    };

/**
 * Bloc « Santé du site » : score du dernier audit réussi (jamais 0 faute de page explorée : `score` est alors null).
 * Source : `loadHealthBlocks` (lecture groupée des audits).
 */
export type HealthBlock =
  /** Aucun audit pour ce site. */
  | { state: "NO_AUDIT" }
  /** Un premier audit est en file ou en cours, sans audit réussi à montrer. */
  | { state: "RUNNING"; queued: boolean }
  /** Aucun audit réussi et le dernier a échoué (message en français, sans secret). */
  | { state: "FAILED"; message: string }
  | {
      state: "OK";
      /** Score 0-100 du dernier audit réussi ; null si aucune page n'a été explorée. */
      score: number | null;
      band: HealthBand | null;
      /** Score de l'audit réussi précédent ; null s'il n'y en a pas ou s'il est inconnu. */
      previousScore: number | null;
      /** Écart en points (1 décimale) ; null si l'un des deux scores manque. */
      change: number | null;
      /** Score d'optimisation 0-100 du dernier audit réussi (compte aussi les avertissements) ; null = audit antérieur au score. */
      optimizationScore: number | null;
      errors: number;
      warnings: number;
      notices: number;
      pagesCrawled: number;
      /** Fin du dernier audit réussi (ISO complet). */
      finishedAt: string;
      /** Un nouvel audit est en file ou en cours. */
      running: boolean;
      /** Signalement d'un échec d'audit récent survenu après le dernier succès. */
      recentFailureMessage?: string | null;
    };

/** Une carte de la page « Projets ». */
export interface ProjectCard {
  id: string;
  name: string;
  domain: string;
  folderId: string | null;
  archived: boolean;
  /** Pour les filtres et l'accessibilité. */
  hasGsc: boolean;
  hasUmami: boolean;
  health: HealthBlock;
  traffic: TrafficBlock;
  visibility: VisibilityBlock;
  speed: SpeedBlock;
  /** Alertes au statut « ouverte » du site (0 = aucune pastille sur la carte). */
  openAlerts: number;
  /**
   * Page d'accueil exclue de l'index Google (dernière inspection Search Console enregistrée) : texte du bandeau de la carte.
   * Absent ou null = rien à signaler (accueil indexé, jamais inspecté, ou site archivé).
   */
  indexation?: ProjectCardIndexation | null;
}

/** Bandeau d'indexation d'une carte de la page « Projets » (textes prêts à afficher, voir src/lib/seo/indexation/labels.ts). */
export interface ProjectCardIndexation {
  /** « critical » : constat récent ; « warning » : constat périmé, à revérifier. */
  tone: "critical" | "warning";
  title: string;
  detail: string;
  checks: string;
}

/** Un dossier de la page « Projets » avec ses cartes (rang d'affichage du dossier respecté, « Sans dossier » en dernier). */
export interface ProjectGroup {
  /** Null = « Sans dossier ». */
  folderId: string | null;
  name: string;
  cards: ProjectCard[];
}

export interface ProjectsDashboard {
  /** Période affichée par le bloc trafic (28 jours, comparée aux 28 précédents). */
  trafficRange: { from: IsoDate; to: IsoDate };
  groups: ProjectGroup[];
  /** Nombre de sites actifs (non archivés) et archivés, tous dossiers confondus, AVANT filtre texte. */
  activeCount: number;
  archivedCount: number;
}

/**
 * Signature de `dashboard.ts` pour la vue d'ensemble d'un site :
 * `loadVisibilityBlocks(siteIds, now?)` renvoie le bloc de chaque `Site.id` demandé (clé = Site.id) en un nombre
 * FIXE de requêtes, quel que soit le nombre de sites. Un identifiant inconnu donne `{ state: "NO_KEYWORDS" }`.
 */
export type LoadVisibilityBlocks = (siteIds: string[], now?: Date) => Promise<Map<string, VisibilityBlock>>;

/** Une alerte ouverte listée dans le bloc « Alertes ouvertes » de la vue d'ensemble. */
export interface OpenAlertItem {
  id: string;
  kind: SeoAlertKind;
  title: string;
  severity: AlertSeverity;
  /** Dernier constat (ISO complet). */
  lastSeenAt: string;
}

export interface OpenAlertsBlock {
  /** Toutes les alertes OPEN du site (pas seulement celles listées). */
  count: number;
  /** Les plus importantes d'abord (gravité, puis dernier constat), 5 au plus. */
  items: OpenAlertItem[];
}

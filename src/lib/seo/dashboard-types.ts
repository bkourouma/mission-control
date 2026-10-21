/**
 * Contrat du lot « Tableaux de bord » (F7) : types partagés entre la logique serveur (`dashboard.ts`), la page
 * « Projets » (`/seo`), la vue d'ensemble d'un site (`/seo/[siteId]`) et les composants `src/components/seo/dashboard/**`.
 * PUR : aucun import de Prisma ni de Node, utilisable côté navigateur. Dates « jour » = textes AAAA-MM-JJ.
 */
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
      /** Variation relative (0,12 = +12 %) ; null si la période précédente est absente ou nulle. */
      change: number | null;
      /** Une valeur de clics par jour, du plus ancien au plus récent (jours sans donnée = 0). */
      sparkline: number[];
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
      /** Trafic estimé mensuel (visites) ; null si inconnu. */
      estimatedTraffic: number | null;
      /** Part de visibilité semaine par semaine (12 semaines au plus), du plus ancien au plus récent. */
      sparkline: number[];
      /** Appareil sur lequel le résumé est calculé. */
      device: RankDevice | null;
      /** Lundi de la dernière semaine relevée (ISO complet, minuit UTC). */
      lastCheckAt: string;
    };

/** Bloc « bientôt » (santé du site, vitesse) tant que l'audit et PageSpeed n'existent pas. */
export interface ComingSoonBlock {
  state: "SOON";
}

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
  health: ComingSoonBlock;
  traffic: TrafficBlock;
  visibility: VisibilityBlock;
  speed: ComingSoonBlock;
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

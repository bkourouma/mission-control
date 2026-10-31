import type { AutopilotEventType, AutopilotRule, EventActor, EventSeverity } from "@/lib/seo/autopilote/types";

/** Un événement du journal en JSON : uniquement les champs affichés (dates en texte ISO, textes déjà masqués). */
export interface JournalEventDto {
  id: string;
  createdAt: string;
  siteId: string | null;
  siteName: string | null;
  recommendationId: string | null;
  type: AutopilotEventType;
  actor: EventActor;
  rule: AutopilotRule | null;
  severity: EventSeverity;
  message: string;
  /** Texte brut (JSON sérialisé, masqué par le journal) : à n'afficher que replié, en texte simple. */
  detail: string | null;
  costUsd: number | null;
  prUrl: string | null;
}

/** Site proposé dans le filtre (sites non archivés). */
export interface JournalSiteDto {
  id: string;
  name: string;
  domain: string;
}

/** Réponse de `GET /api/seo/autopilote/evenements`. */
export interface JournalListDto {
  items: JournalEventDto[];
  /** Nombre d'événements correspondant aux filtres (hors curseur). */
  total: number;
  /** Curseur à renvoyer dans `before` pour la page suivante ; null = fin de la liste. */
  nextBefore: string | null;
  /** Coût du mois en cours (UTC), du site filtré ou de tous les sites. */
  monthCostUsd: number;
  sites: JournalSiteDto[];
}

export type PeriodId = "tout" | "7j" | "30j" | "perso";

/** Filtres de l'écran, tels qu'ils vivent dans l'adresse (`?site=&type=&gravite=&periode=&du=&au=`). */
export interface JournalFilters {
  site: string;
  type: AutopilotEventType | "";
  gravite: EventSeverity | "";
  periode: PeriodId;
  /** Jour AAAA-MM-JJ (période personnalisée uniquement). */
  du: string;
  au: string;
}

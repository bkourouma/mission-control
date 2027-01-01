/**
 * Annotations des courbes (SeoChartAnnotation) : types partagés par le serveur et l'écran.
 * Ce fichier ne dépend ni de Prisma ni de React : il peut être importé partout.
 */

/** Liste fermée des types d'annotation (colonne `type`). */
export const ANNOTATION_TYPES = ["deploy", "google_update", "content", "manual"] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

/** Libellés français (aussi utilisés comme préfixe sur la courbe). */
export const ANNOTATION_TYPE_LABELS: Record<AnnotationType, string> = {
  deploy: "Mise en ligne",
  google_update: "Mise à jour Google",
  content: "Contenu",
  manual: "Autre",
};

/** Portée : ce site seulement, ou tous les sites (colonne `siteId` à null). */
export const ANNOTATION_SCOPES = ["site", "all"] as const;
export type AnnotationScope = (typeof ANNOTATION_SCOPES)[number];

export const ANNOTATION_SCOPE_LABELS: Record<AnnotationScope, string> = { site: "Ce site", all: "Tous les sites" };

/** `manual` et `autopilot` viennent de la table ; `automatic` désigne un événement lu ailleurs (publication, déploiement), jamais écrit. */
export type AnnotationSource = "manual" | "autopilot" | "automatic";

export const ANNOTATION_LABEL_MAX = 80;
export const ANNOTATION_URL_MAX = 500;
/** Nombre maximal d'annotations renvoyées par lecture. */
export const ANNOTATION_LIST_MAX = 500;

export interface ChartAnnotationDto {
  /** Identifiant de la table, ou `auto:…` pour un événement automatique. */
  id: string;
  /** Date AAAA-MM-JJ. */
  date: string;
  type: AnnotationType;
  label: string;
  url: string | null;
  scope: AnnotationScope;
  source: AnnotationSource;
  /** Vrai seulement pour une annotation manuelle : seules celles-ci se modifient et se suppriment depuis l'écran. */
  editable: boolean;
}

export const isAnnotationType = (value: unknown): value is AnnotationType => typeof value === "string" && (ANNOTATION_TYPES as readonly string[]).includes(value);

/** Préfixe des identifiants d'événements automatiques (jamais présents dans la table). */
export const AUTO_ID_PREFIX = "auto:";

/** Mention obligatoire partout où des repères datés sont affichés à côté d'une courbe ou d'une variation. */
export const CORRELATION_NOTICE = "Repère temporel indicatif : corrélation uniquement, jamais preuve de cause à effet";

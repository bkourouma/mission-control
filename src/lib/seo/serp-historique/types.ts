import type { RankDevice } from "@/lib/seo/rank-types";

/**
 * Types et constantes PURS du « top 10 Google des mots-clés suivis » (historique de la 1re page de résultats). Aucun accès base ni
 * réseau ici. Le top 10 est tiré de la réponse DataForSEO déjà payée pour le relevé de position : surcoût nul.
 */

// ─────────────────────────────────────────────────────────────
// Réglage par site
// ─────────────────────────────────────────────────────────────

export const MODES_TOP10 = ["tous", "prioritaires_et_chutes", "desactive"] as const;
/** `tous` : chaque relevé ; `prioritaires_et_chutes` : mots-clés « prioritaire » ou position en baisse de plus de 5 places ; `desactive` : rien. */
export type ModeTop10 = (typeof MODES_TOP10)[number];
/** Défaut quand le site n'a pas de ligne de réglage (hypothèse H1 du superviseur : coût nul, la comparaison a besoin du relevé d'avant la chute). */
export const MODE_TOP10_DEFAUT: ModeTop10 = "tous";

export const LIBELLES_MODE_TOP10: Record<ModeTop10, string> = {
  tous: "Tous les relevés",
  prioritaires_et_chutes: "Mots-clés prioritaires et chutes de position",
  desactive: "Désactivé",
};

export function estModeTop10(valeur: unknown): valeur is ModeTop10 {
  return typeof valeur === "string" && (MODES_TOP10 as readonly string[]).includes(valeur);
}

/** Une position est une « chute » quand elle baisse de PLUS de ce nombre de places (ou sort du top 100) par rapport au relevé précédent de la même série. */
export const SEUIL_CHUTE_PLACES = 5;

/** Les lignes écrites par cette collecte (codeLieu > 0) sont purgées après ce délai ; les lignes héritées (codeLieu 0) ne le sont jamais. */
export const TOP10_RETENTION_JOURS = 180;

// ─────────────────────────────────────────────────────────────
// Page de résultats
// ─────────────────────────────────────────────────────────────

/** Bornes de ce qui est enregistré par relevé (texte et nombres d'entrées plafonnés). */
export const TOP10_MAX_RESULTATS = 10;
export const TOP10_MAX_TITRE = 200;
export const TOP10_MAX_EXTRAIT = 400;
export const TOP10_MAX_URL = 500;
export const TOP10_MAX_BLOCS = 30;
export const TOP10_MAX_DOMAINES_BLOC = 5;

/** Un résultat naturel du top 10. */
export interface ResultatTop10 {
  /** Position naturelle (rank_group), 1 à 10. */
  position: number;
  /** Minuscules, sans « www. ». */
  domaine: string;
  url: string | null;
  titre: string | null;
  /** Extrait (description) affiché par Google ; null si absent ou si le relevé est « réduit ». */
  extrait: string | null;
  /** Rang absolu sur la page (tous éléments confondus), null si inconnu. */
  rangAbsolu: number | null;
}

/**
 * Types de blocs (hors résultats naturels). Les 7 premiers sont les éléments déjà suivis (`SerpFeature`), les autres sont propres au
 * top 10 : ils ne sont JAMAIS ajoutés à `SeoRankCheck.features` (le calcul de visibilité et les alertes n'en dépendent pas).
 */
export const TYPES_BLOC_SERP = [
  "ai_overview",
  "featured_snippet",
  "local_pack",
  "people_also_ask",
  "knowledge_graph",
  "images",
  "video",
  "top_stories",
  "discussions_and_forums",
  "short_videos",
  "shopping",
  "popular_products",
  "perspectives",
  "twitter",
  "recipes",
  "answer_box",
  "map",
  "events",
  "jobs",
  "hotels_pack",
  "paid",
  "related_searches",
] as const;
export type TypeBlocSerp = (typeof TYPES_BLOC_SERP)[number];

export const LIBELLES_BLOC_SERP: Record<TypeBlocSerp, string> = {
  ai_overview: "AI Overview",
  featured_snippet: "Extrait optimisé",
  local_pack: "Pack local",
  people_also_ask: "Autres questions posées",
  knowledge_graph: "Panneau de connaissances",
  images: "Images",
  video: "Vidéos",
  top_stories: "À la une",
  discussions_and_forums: "Discussions et forums",
  short_videos: "Vidéos courtes",
  shopping: "Shopping",
  popular_products: "Produits populaires",
  perspectives: "Points de vue",
  twitter: "Publications X",
  recipes: "Recettes",
  answer_box: "Réponse directe",
  map: "Carte",
  events: "Événements",
  jobs: "Offres d'emploi",
  hotels_pack: "Hôtels",
  paid: "Annonces",
  related_searches: "Recherches associées",
};

export function estTypeBlocSerp(valeur: unknown): valeur is TypeBlocSerp {
  return typeof valeur === "string" && (TYPES_BLOC_SERP as readonly string[]).includes(valeur);
}

/** Un bloc de la 1re page (autre qu'un résultat naturel). */
export interface BlocSerp {
  type: TypeBlocSerp;
  /** Rang absolu du bloc sur la page ; null si inconnu (relevé « réduit » : seul le type est connu). */
  rang: number | null;
  /** Domaines présents dans le bloc (5 au plus), normalisés ; vide si inconnu. */
  domaines: string[];
}

/** La 1re page d'un relevé : top 10 naturel + blocs. */
export interface PageSerpTop10 {
  top10: ResultatTop10[];
  blocs: BlocSerp[];
}

// ─────────────────────────────────────────────────────────────
// Lecture
// ─────────────────────────────────────────────────────────────

/** `complet` : ligne SerpCheck détaillée (titres, extraits, blocs) ; `reduit` : repli sur SeoRankCheck.results (domaines et URL, sans titre ni extrait). */
export type NiveauDetailTop10 = "complet" | "reduit";

/** Un relevé du top 10 tel que renvoyé par `lireTop10MotCle` (voir lecture.ts). */
export interface ReleveTop10 {
  /** Date ISO du relevé. */
  date: string;
  appareil: RankDevice;
  codeLieu: number;
  /** Position naturelle du site (1-100), null = non classé, sauf si `positionNote` est présent. */
  positionSite: number | null;
  /** Position non mesurée (page de résultats tronquée) : « non mesuré au-delà du rang N ». Le site n'est alors PAS dit non classé. */
  positionNote?: string;
  /** URL du site classée, null si non classé. */
  urlSite: string | null;
  detail: NiveauDetailTop10;
  top10: ResultatTop10[];
  /** Blocs connus : pour un relevé « réduit », les éléments de SeoRankCheck.features (rang null, domaines = featureHolders). */
  blocs: BlocSerp[];
}

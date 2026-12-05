/**
 * Types INTERNES des notes en direct : entrée de `scoreContent`, document analysé (blocs, images, liens),
 * résultats détaillés pour l'éditeur. Le contrat public des notes (`ContentScores` et ses parties) reste
 * dans `../types.ts` et n'est pas redéfini ici.
 *
 * Fichier pur : aucun import serveur, utilisable dans le navigateur.
 */
import type { ContentBrief, ToneLevel } from "../types";

/* -------------------------------------------------------------------------- */
/* Entrée                                                                      */
/* -------------------------------------------------------------------------- */

export type ContentFormat = "auto" | "html" | "text";

export interface ScoreContentInput {
  /** HTML de l'éditeur (`editor.getHTML()`) ou texte brut (voir `format`). */
  html: string;
  /** `auto` (défaut) : HTML si le contenu contient une balise, texte brut sinon. */
  format?: ContentFormat;
  brief: ContentBrief;
  /** Titre de la page ou du document (balise title). Absent : le premier H1 du contenu en tient lieu. */
  title?: string;
  /** Mot-clé cible. Absent : `brief.keyword`. */
  keyword?: string;
  /** Domaine du site (« exemple.fr »), pour reconnaître les liens internes. Les liens relatifs sont toujours internes. */
  siteDomain?: string;
  /**
   * Adresses des pages indexables du site (dernier audit) : quand la liste est renseignée et non vide, un lien interne
   * ne compte que s'il pointe vers l'une d'elles (voir seo.ts). Absent ou vide : comportement historique.
   */
  knownInternalUrls?: readonly string[];
  /**
   * Vrai quand `knownInternalUrls` est une liste TRONQUÉE (index borné à 2 000 pages) : un lien interne absent de la liste
   * n'est alors pas forcément inconnu ; il compte comme lien interne normal et n'est pas signalé. Sans effet sans liste.
   */
  knownInternalUrlsTruncated?: boolean;
  /** Ton visé (fiche du site). Absent : `brief.tone`. */
  targetTone?: ToneLevel;
}

/* -------------------------------------------------------------------------- */
/* Document analysé                                                            */
/* -------------------------------------------------------------------------- */

/** Étendue dans un texte : `start` inclus, `end` exclu, en unités UTF-16 (indices de `String.slice`). */
export interface TextSpan {
  start: number;
  end: number;
}

export type BlockKind = "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "li" | "blockquote" | "pre" | "other";

/**
 * Bloc de texte = ce que l'éditeur TipTap (ProseMirror) appelle un « textblock » : paragraphe, titre, bloc de code,
 * ou élément de liste / citation / cellule qui porte directement du texte. Les blocs sont numérotés dans l'ordre
 * du document : le n-ième bloc ici est le n-ième `textblock` rencontré par `doc.descendants`.
 */
export interface ParsedBlock {
  index: number;
  kind: BlockKind;
  /** Niveau du titre (1 à 6), sinon null. */
  level: number | null;
  /** Texte décodé du bloc (entités résolues, espaces compressés, sans espace de bord). */
  text: string;
  /** Position du début du bloc dans `ParsedDocument.text`. */
  start: number;
  /** Position de fin (exclue) du bloc dans `ParsedDocument.text`. */
  end: number;
}

export interface ParsedImage {
  src: string;
  /** Texte alternatif : null si l'attribut est absent, chaîne vide s'il est vide. */
  alt: string | null;
}

export interface ParsedLink {
  href: string;
  text: string;
}

export interface ParsedDocument {
  format: "html" | "text";
  blocks: ParsedBlock[];
  /** Texte brut du document : le texte des blocs joints par « \n ». Toutes les positions des notes s'y rapportent. */
  text: string;
  images: ParsedImage[];
  links: ParsedLink[];
}

/* -------------------------------------------------------------------------- */
/* Résultats détaillés pour l'éditeur                                          */
/* -------------------------------------------------------------------------- */

/**
 * Plage à surligner dans l'éditeur (format détaillé dans `editor-ranges.ts`). Les positions sont relatives au bloc
 * ET au texte brut du document, pour que l'écran choisisse la plus pratique.
 */
export interface HighlightRange {
  /** Numéro du bloc (textblock) qui contient la phrase. */
  blockIndex: number;
  /** Début de la phrase dans le texte du bloc (inclus). */
  from: number;
  /** Fin de la phrase dans le texte du bloc (exclue). */
  to: number;
  /** Début dans le texte brut du document (`ParsedDocument.text`). */
  start: number;
  /** Fin dans le texte brut du document (exclue). */
  end: number;
  /** Sujet couvert par la phrase, null si aucun. */
  topicId: string | null;
}

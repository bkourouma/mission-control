/**
 * Couleurs des sujets du brief, pour le surlignage du texte et la légende du panneau de notes.
 *
 * Huit teintes pour le thème sombre, choisies dans la palette d'Okabe et Ito : elles restent
 * distinctes entre elles pour les formes courantes de daltonisme, car elles varient en teinte
 * ET en luminosité. Une neuvième couleur, neutre, sert aux phrases sans sujet connu.
 */

export interface TopicColor {
  index: number;
  /** Nom de la couleur, en toutes lettres (pour les lecteurs d'écran et les infobulles). */
  label: string;
  /** Couleur pleine (pastille, barre). */
  swatch: string;
  /** Fond translucide pour le surlignage d'un texte dans l'éditeur. */
  highlight: string;
}

const HIGHLIGHT_ALPHA = 0.28;

function color(index: number, label: string, rgb: readonly [number, number, number]): TopicColor {
  const [r, g, b] = rgb;
  const hex = [r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("");
  return { index, label, swatch: `#${hex}`, highlight: `rgba(${r}, ${g}, ${b}, ${HIGHLIGHT_ALPHA})` };
}

/** Les huit couleurs de sujets, puis la couleur neutre en dernière position. */
export const TOPIC_COLORS: readonly TopicColor[] = [
  color(0, "Bleu ciel", [86, 180, 233]),
  color(1, "Orange", [230, 159, 0]),
  color(2, "Vert", [0, 158, 115]),
  color(3, "Jaune", [240, 228, 66]),
  color(4, "Rose", [204, 121, 167]),
  color(5, "Vermillon", [213, 94, 0]),
  color(6, "Bleu", [0, 114, 178]),
  color(7, "Gris clair", [190, 190, 200]),
  color(8, "Neutre", [148, 163, 184]),
];

/** Nombre de couleurs réservées aux sujets (la dernière, neutre, n'en fait pas partie). */
export const TOPIC_COLOR_COUNT = TOPIC_COLORS.length - 1;

/** Couleur neutre : sujet inconnu ou phrase sans sujet. */
export const NEUTRAL_TOPIC_COLOR: TopicColor = TOPIC_COLORS[TOPIC_COLOR_COUNT];

/**
 * Couleur d'un sujet : celle de son rang dans `topics` (en repartant au début après huit sujets).
 * Un identifiant nul ou absent de la liste donne la couleur neutre.
 */
export function topicColorFor(topics: readonly { id: string }[], topicId: string | null): TopicColor {
  if (topicId === null || topicId === undefined) return NEUTRAL_TOPIC_COLOR;
  const position = topics.findIndex((t) => t.id === topicId);
  if (position < 0) return NEUTRAL_TOPIC_COLOR;
  return TOPIC_COLORS[position % TOPIC_COLOR_COUNT];
}

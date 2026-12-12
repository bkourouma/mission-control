/**
 * Outils de TÂCHES et de RÉGLAGES du chat (créer ou modifier une tâche, ajuster un réglage…). Liste remplie par le LOT 4
 * (outils de tâches et réglages), qui ne touche que ce dossier (`src/lib/seo/chat/outils/taches/`).
 *
 * Chaque outil est défini avec `definirOutil` (voir l'en-tête de `../contrat.ts`) ; une écriture porte une politique de
 * confirmation explicite. Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 */
import type { OutilChat } from "../contrat";

export const OUTILS_TACHES: readonly OutilChat[] = [];

/**
 * Outils de LECTURE du chat avec le superviseur SEO. Liste remplie par le LOT 2 (outils de lecture), qui ne touche que ce
 * dossier (`src/lib/seo/chat/outils/lecture/`).
 *
 * Chaque outil est défini avec `definirOutil` (voir l'en-tête de `../contrat.ts`) : genre `LECTURE`, aucune confirmation,
 * aucune écriture et aucune dépense. Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 */
import type { OutilChat } from "../contrat";

export const OUTILS_LECTURE: readonly OutilChat[] = [];

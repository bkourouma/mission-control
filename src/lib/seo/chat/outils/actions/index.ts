/**
 * Outils d'ACTION du superviseur pour le chat (lancer une action SEO du centre de pilotage, créer une recommandation, une
 * issue…). Liste remplie par le LOT 3 (outils d'action du superviseur), qui ne touche que ce dossier
 * (`src/lib/seo/chat/outils/actions/`).
 *
 * Chaque outil est défini avec `definirOutil` (voir l'en-tête de `../contrat.ts`) : genre `ECRITURE` dès qu'il crée, déclenche
 * ou dépense, avec une politique de confirmation explicite (mode `SELON_ENTREES` + devis pour une action payante, plafond
 * transmis par `plafondDepenseUsd(contexte)`). Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 */
import type { OutilChat } from "../contrat";

export const OUTILS_ACTIONS: readonly OutilChat[] = [];

/**
 * Outils du groupe « documents » : fichiers joints par l'utilisateur et documents de rédaction complets (voir le README du dossier
 * `src/lib/seo/chat/pieces-jointes/`). `supprimer_fichier_joint` appartient au groupe « suppressions ».
 */
import type { OutilChat } from "../contrat";
import { OUTILS_DOCUMENTS_REDACTION } from "./documents-redaction";
import { OUTILS_FICHIERS_JOINTS } from "./fichiers-joints";

export const OUTILS_DOCUMENTS: readonly OutilChat[] = [...OUTILS_FICHIERS_JOINTS, ...OUTILS_DOCUMENTS_REDACTION];

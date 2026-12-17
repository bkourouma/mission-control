/**
 * Réglages des pièces jointes du chat. Lus À CHAQUE APPEL (jamais à l'import), environnement injectable pour les tests.
 *
 * Variables (toutes facultatives) :
 * - CHAT_ATTACH_DIR                    dossier de stockage, HORS webroot (défaut : <cwd>/data/chat-pieces-jointes, sur le volume /app/data) ;
 * - CHAT_ATTACH_MAX_MB                 taille maximale d'un fichier, en Mo (défaut 10, plafond dur 50) ;
 * - CHAT_ATTACH_MAX_FILES              fichiers par message (défaut 5, plafond dur 20) ;
 * - CHAT_ATTACH_SITE_MONTH_QUOTA_MB    stockage par site et par mois civil (UTC), en Mo (défaut 200) ;
 * - CHAT_ATTACH_CLAMAV_HOST / _PORT    démon ClamAV (clamd, protocole INSTREAM) ; non défini = pas d'antivirus (statut NON_ANALYSE) ;
 * - CHAT_ATTACH_EXTRACT_MAX_CHARS      texte extrait conservé par fichier, en caractères (défaut 200 000, plafond dur 1 000 000) ;
 * - CHAT_ATTACH_EXTRACT_MAX_PAGES      pages lues d'un PDF (défaut 200) ;
 * - CHAT_ATTACH_EXTRACT_TIMEOUT_S      durée maximale d'une extraction, en secondes (défaut 30) ;
 * - CHAT_ATTACH_OCR                    « on » pour extraire le texte des images (étape suivante) ; défaut désactivé (coût).
 */
import path from "node:path";

export interface ReglagesPiecesJointes {
  dossier: string;
  tailleMaxOctets: number;
  fichiersMaxParMessage: number;
  quotaSiteMoisOctets: number;
  clamav: { host: string; port: number } | null;
  ocr: boolean;
  extractionMaxCaracteres: number;
  extractionMaxPages: number;
  extractionDelaiMs: number;
}

export const DEFAUT_TAILLE_MAX_MO = 10;
export const DEFAUT_FICHIERS_MAX = 5;
export const DEFAUT_QUOTA_SITE_MOIS_MO = 200;
const PLAFOND_TAILLE_MO = 50;
const PLAFOND_FICHIERS = 20;
const MO = 1024 * 1024;

type Env = Record<string, string | undefined>;

function entierBorne(brut: string | undefined, defaut: number, min: number, max: number): number {
  const n = Number(brut?.trim());
  return Number.isFinite(n) && n >= min ? Math.min(Math.floor(n), max) : defaut;
}

export function lireReglagesPiecesJointes(env: Env = process.env): ReglagesPiecesJointes {
  const host = env.CHAT_ATTACH_CLAMAV_HOST?.trim();
  return {
    dossier: path.resolve(env.CHAT_ATTACH_DIR?.trim() || path.join(process.cwd(), "data", "chat-pieces-jointes")),
    tailleMaxOctets: entierBorne(env.CHAT_ATTACH_MAX_MB, DEFAUT_TAILLE_MAX_MO, 1, PLAFOND_TAILLE_MO) * MO,
    fichiersMaxParMessage: entierBorne(env.CHAT_ATTACH_MAX_FILES, DEFAUT_FICHIERS_MAX, 1, PLAFOND_FICHIERS),
    quotaSiteMoisOctets: entierBorne(env.CHAT_ATTACH_SITE_MONTH_QUOTA_MB, DEFAUT_QUOTA_SITE_MOIS_MO, 1, 100_000) * MO,
    clamav: host ? { host, port: entierBorne(env.CHAT_ATTACH_CLAMAV_PORT, 3310, 1, 65_535) } : null,
    ocr: env.CHAT_ATTACH_OCR?.trim().toLowerCase() === "on",
    extractionMaxCaracteres: entierBorne(env.CHAT_ATTACH_EXTRACT_MAX_CHARS, 200_000, 1_000, 1_000_000),
    extractionMaxPages: entierBorne(env.CHAT_ATTACH_EXTRACT_MAX_PAGES, 200, 1, 2_000),
    extractionDelaiMs: entierBorne(env.CHAT_ATTACH_EXTRACT_TIMEOUT_S, 30, 1, 300) * 1000,
  };
}

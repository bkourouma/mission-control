/**
 * Balise à coller dans le HTML du site suivi — logique PURE (importable côté navigateur : l'écran peut recalculer la balise
 * quand l'utilisateur change l'échantillonnage, à partir de `scriptUrl` et de la clé reçus de l'API).
 *
 *   <script src="https://tableau.example.com/mc-vitals.js" data-key="…" data-sample="0.5" defer></script>
 *
 * `data-sample` : part des visites mesurées, de 0 à 1 (1 = toutes, défaut ; 0,1 = une visite sur dix). Toujours écrit, pour être
 * réglable à la main dans le HTML du site.
 */

/** Nom du fichier servi depuis public/. */
export const WEB_VITALS_SCRIPT_FILE = "mc-vitals.js";
export const DEFAULT_SAMPLE_RATE = 1;

/** Adresse publique du script à partir de l'adresse du tableau de bord (APP_URL), sans barre finale en double. */
export const vitalsScriptUrl = (appUrl: string): string => `${appUrl.replace(/\/+$/, "")}/${WEB_VITALS_SCRIPT_FILE}`;

/** Ramène un taux d'échantillonnage dans [0, 1], 4 décimales au plus ; valeur invalide → 1. */
export function normalizeSampleRate(sample: unknown): number {
  const n = typeof sample === "string" && sample.trim() !== "" ? Number(sample) : sample;
  if (typeof n !== "number" || !Number.isFinite(n)) return DEFAULT_SAMPLE_RATE;
  return Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000;
}

const escapeAttr = (v: string): string => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Balise prête à coller (une ligne). */
export function buildVitalsSnippet(opts: { scriptUrl: string; key: string; sample?: number }): string {
  const sample = normalizeSampleRate(opts.sample ?? DEFAULT_SAMPLE_RATE);
  return `<script src="${escapeAttr(opts.scriptUrl)}" data-key="${escapeAttr(opts.key)}" data-sample="${sample}" defer></script>`;
}

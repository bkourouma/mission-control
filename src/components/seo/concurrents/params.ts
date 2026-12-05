/**
 * Paramètres d'adresse de l'écran Concurrents (logique pure, testée dans params.test.ts).
 * Analyse tolérante : toute valeur invalide retombe sur la valeur par défaut. La construction d'adresse retire
 * les valeurs par défaut pour garder des liens courts.
 */
import { COMPARISON_WEEKS_OPTIONS, DEFAULT_COMPARISON_WEEKS, DEFAULT_VARIATION_WINDOW } from "@/lib/seo/competitors-types";
import { isRankDevice, VARIATION_WINDOWS, type RankDevice, type VariationWindow } from "@/lib/seo/rank-types";

// Ajouter une vue = une ligne ici, une ligne dans `TABS` (tabs-nav.tsx) et une entrée dans `VIEWS` (page.tsx).
export const CONCURRENT_VIEWS = ["comparaison", "decouverte", "variations", "domaine", "ecart", "historique", "pages"] as const;
export type ConcurrentView = (typeof CONCURRENT_VIEWS)[number];
export const DEFAULT_VIEW: ConcurrentView = "comparaison";

export interface ConcurrentsParams {
  vue: ConcurrentView;
  /** null = non précisé : le chargement retient l'appareil qui a des relevés. */
  appareil: RankDevice | null;
  semaines: number;
  fenetre: VariationWindow;
  /** Domaine normalisé, ou null. */
  domaine: string | null;
  generiques: boolean;
}

export const DEFAULT_PARAMS: ConcurrentsParams = {
  vue: DEFAULT_VIEW,
  appareil: null,
  semaines: DEFAULT_COMPARISON_WEEKS,
  fenetre: DEFAULT_VARIATION_WINDOW,
  domaine: null,
  generiques: false,
};

type RawSearch = Record<string, string | string[] | undefined> | URLSearchParams | undefined | null;

function first(raw: RawSearch, key: string): string | undefined {
  if (!raw) return undefined;
  if (raw instanceof URLSearchParams) return raw.get(key) ?? undefined;
  const v = raw[key];
  return Array.isArray(v) ? v[0] : v;
}

/** Domaine saisi dans l'adresse → forme normalisée (minuscules, sans protocole, chemin ni « www. »), ou null si invalide. */
export function normalizeDomainParam(value: string | undefined | null): string | null {
  if (!value) return null;
  let d = value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.split(/[/?#]/)[0].replace(/^www\./, "").replace(/\.$/, "");
  if (d.length < 3 || d.length > 253) return null;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) ? d : null;
}

export function parseConcurrentsParams(raw: RawSearch): ConcurrentsParams {
  const vue = first(raw, "vue");
  const appareil = first(raw, "appareil");
  const semaines = Number(first(raw, "semaines"));
  const fenetre = Number(first(raw, "fenetre"));
  return {
    vue: (CONCURRENT_VIEWS as readonly string[]).includes(vue ?? "") ? (vue as ConcurrentView) : DEFAULT_VIEW,
    appareil: isRankDevice(appareil) ? appareil : null,
    semaines: (COMPARISON_WEEKS_OPTIONS as readonly number[]).includes(semaines) ? semaines : DEFAULT_COMPARISON_WEEKS,
    fenetre: (VARIATION_WINDOWS as readonly number[]).includes(fenetre) ? (fenetre as VariationWindow) : DEFAULT_VARIATION_WINDOW,
    domaine: normalizeDomainParam(first(raw, "domaine")),
    generiques: first(raw, "generiques") === "1",
  };
}

/** Texte de la requête (sans « ? »), valeurs par défaut retirées ; les réglages sans objet pour la vue sont omis. */
export function buildConcurrentsQuery(state: ConcurrentsParams): string {
  const q = new URLSearchParams();
  if (state.vue !== DEFAULT_VIEW) q.set("vue", state.vue);
  if (state.appareil) q.set("appareil", state.appareil);
  if (state.vue === "comparaison" && state.semaines !== DEFAULT_COMPARISON_WEEKS) q.set("semaines", String(state.semaines));
  if ((state.vue === "decouverte" || state.vue === "variations") && state.fenetre !== DEFAULT_VARIATION_WINDOW) q.set("fenetre", String(state.fenetre));
  if ((state.vue === "variations" || state.vue === "domaine") && state.domaine) q.set("domaine", state.domaine);
  if (state.vue === "decouverte" && state.generiques) q.set("generiques", "1");
  return q.toString();
}

/** Adresse de l'écran pour un site, avec modifications `patch` appliquées à l'état courant. */
export function concurrentsHref(siteId: string, state: ConcurrentsParams, patch: Partial<ConcurrentsParams> = {}): string {
  const query = buildConcurrentsQuery({ ...state, ...patch });
  return `/seo/${encodeURIComponent(siteId)}/concurrents${query ? `?${query}` : ""}`;
}

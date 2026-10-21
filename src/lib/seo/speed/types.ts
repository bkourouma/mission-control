/**
 * Contrats internes du volet « vitesse » (lot 3 du chantier « seo-audit »), partagés entre le client PageSpeed Insights,
 * l'analyse de la réponse, les recommandations en français, le choix des pages et l'exécution des mesures.
 * TypeScript pur : aucune dépendance serveur. Le contrat de lecture destiné aux écrans reste dans `../audit/types-speed.ts`.
 */
import type { CruxData, LabData, SpeedDevice, SpeedRecommendation } from "../audit/types-speed";

/** Valeur de `strategy` attendue par l'API PageSpeed Insights v5. */
export type PsiStrategy = "mobile" | "desktop";

export const PSI_STRATEGY: Record<SpeedDevice, PsiStrategy> = { MOBILE: "mobile", DESKTOP: "desktop" };

/** Requête transmise au transport. La clé d'API est séparée de l'adresse : elle n'est jamais journalisée ni mise dans un message. */
export type PsiTransportRequest = {
  pageUrl: string; // page à mesurer
  strategy: PsiStrategy;
  locale: string; // « fr »
  apiKey: string | null;
  timeoutMs: number;
};

/** Réponse HTTP brute. `body` est le JSON décodé (ou null si le corps n'est pas du JSON). */
export type PsiTransportResponse = {
  status: number;
  body: unknown;
  retryAfterMs: number | null; // en-tête Retry-After converti, null s'il est absent
};

/** Transport injectable : les tests simulent les réponses. Lève une `Error` (message sans clé) en cas de délai dépassé ou d'erreur réseau. */
export type PsiTransport = (req: PsiTransportRequest) => Promise<PsiTransportResponse>;

/**
 * Résultat d'un appel : jamais d'exception pour une erreur métier.
 * - `quota` : quota de l'API dépassé, le reste de la série doit s'arrêter ;
 * - `failed` : cette page seule est en échec (message en français, sans clé).
 */
export type PagespeedResult = { ok: true; body: unknown } | { ok: false; reason: "quota" | "failed"; message: string };

export interface PagespeedClient {
  /** Mesure une page. Les appels d'un même client sont exécutés un par un, avec une petite pause entre deux. */
  run(pageUrl: string, device: SpeedDevice): Promise<PagespeedResult>;
}

/** État de la clé pour les écrans. La valeur de la clé n'en fait jamais partie. */
export type PagespeedKeyState = { configured: boolean; message: string | null };

/** Résultat de l'analyse d'une réponse PageSpeed Insights. */
export type ParsedPagespeed = {
  crux: CruxData | null; // null : pas assez de visiteurs pour que Google publie des données
  lab: LabData | null; // null : mesure de laboratoire en échec
  recommendations: SpeedRecommendation[]; // déjà en français, triées par gain décroissant
  error: string | null; // message en français quand Lighthouse a échoué
};

/** Recommandation localisée. `translated` est faux pour un audit absent de la table (titre anglais de Google conservé). */
export type LocalizedAudit = { title: string; description: string; translated: boolean };

/**
 * Utilitaires communs des outils d'action du chat (lot 3). Aucune lecture d'environnement ni accès à la base à l'import.
 * Les outils d'action n'écrivent QUE par les services métier du superviseur et du centre de pilotage (jamais en SQL).
 */
import { echec, type ContexteOutil, type ResultatEchec } from "../contrat";

export { formatUsd } from "@/lib/seo/superviseur/centre/lanceurs/plafond";

/** Nombre maximal de sites par appel d'outil. */
export const LIMITE_SITES = 20;

/** Texte de modèle ou de base sur une seule ligne : espaces et caractères de contrôle réduits, borné (« … » si coupé). */
export function texteCourt(texte: unknown, max: number): string {
  const brut = typeof texte === "string" ? texte : "";
  const propre = brut.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return propre.length > max ? `${propre.slice(0, Math.max(0, max - 1)).trimEnd()}…` : propre;
}

/** Sites visés : la liste donnée (sans doublon, ordre conservé), sinon le site de la conversation, sinon liste vide. */
export function resoudreSites(siteIds: readonly string[] | null, contexte: Pick<ContexteOutil, "siteId">): string[] {
  const liste = siteIds && siteIds.length > 0 ? siteIds : contexte.siteId ? [contexte.siteId] : [];
  return [...new Set(liste)];
}

/** Message de refus standard quand aucun site n'est précisé et que la discussion n'est rattachée à aucun site. */
export const ECHEC_SITE_MANQUANT = (): ResultatEchec =>
  echec("ENTREES_INVALIDES", "Aucun site précisé : indiquez au moins un site (siteIds), cette discussion n'est rattachée à aucun site.");

/** Refus `NON_AUTORISE` quand la discussion est rattachée à un autre site que celui de l'objet visé (recommandation…). */
export function siteHorsPerimetre(contexte: Pick<ContexteOutil, "siteId">, siteIdObjet: string): boolean {
  return contexte.siteId !== null && contexte.siteId !== siteIdObjet;
}

export const MESSAGE_HORS_PERIMETRE = "Cette discussion est rattachée à un autre site : l'objet visé appartient à un autre site.";

/**
 * Traduit une erreur CONNUE d'un service du superviseur en refus métier (`echec`), sans jamais exposer de détail technique ;
 * `null` pour toute autre erreur (l'appelant la relance : le contrat la transforme en `ERREUR` générique).
 */
export async function erreurServiceVersEchec(erreur: unknown): Promise<ResultatEchec | null> {
  // Chargés à l'appel : importer ce fichier n'ouvre jamais la base (les modules du superviseur importent `@/lib/db`).
  const [{ HttpError }, { ApplyError }, { TransitionRefusee }, { RecommendationIntrouvable, StatutModifieEntreTemps }] = await Promise.all([
    import("@/lib/http"),
    import("@/lib/seo/superviseur/executeurs/types"),
    import("@/lib/seo/superviseur/statuts"),
    import("@/lib/seo/superviseur/store"),
  ]);
  if (erreur instanceof ApplyError) {
    switch (erreur.code) {
      case "INTROUVABLE":
        return echec("INTROUVABLE", erreur.message);
      case "DEJA_EN_COURS":
        return echec("DEJA_EN_COURS", erreur.message);
      case "PLAFOND_ATTEINT":
        return echec("PLAFOND", erreur.message);
      default:
        return echec("INDISPONIBLE", erreur.message); // STATUT_REFUSE, PREREQUIS_MANQUANT, TYPE_REFUSE
    }
  }
  if (erreur instanceof RecommendationIntrouvable) return echec("INTROUVABLE", "Recommandation introuvable.");
  if (erreur instanceof StatutModifieEntreTemps) return echec("DEJA_EN_COURS", erreur.message);
  if (erreur instanceof TransitionRefusee) return echec("INDISPONIBLE", erreur.message);
  if (erreur instanceof HttpError) {
    if (erreur.status === 404) return echec("INTROUVABLE", erreur.message);
    if (erreur.status === 409) return echec("DEJA_EN_COURS", erreur.message);
    if (erreur.status === 402) return echec("PLAFOND", erreur.message);
    if (erreur.status === 400 || erreur.status === 422) return echec("ENTREES_INVALIDES", erreur.message);
    if (erreur.status === 403 || erreur.status === 429 || erreur.status === 503) return echec("INDISPONIBLE", erreur.message);
  }
  return null;
}

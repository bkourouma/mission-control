/**
 * Libellés PURS de l'estimation des écrans Positions : courbe de taux de clic (calibrée ou standard) et origine de la demande
 * (volume de recherche, impressions Google, aucune). Testés dans `estimation.test.ts`.
 */
import { formatCount } from "@/components/seo/ui/format";
import type { CtrCurveInfo, DemandCoverage } from "@/lib/seo/rank-metrics-types";

const plural = (n: number, one: string, many: string): string => (n > 1 ? many : one);

/** « Courbe calibrée sur vos données (12 345 impressions) » ou « Courbe standard » (courbe absente = standard). */
export function ctrCurveLabel(curve: CtrCurveInfo | null | undefined): string {
  if (!curve || curve.source !== "calibrated" || curve.sampleImpressions <= 0) return "Courbe standard";
  const n = curve.sampleImpressions;
  return `Courbe calibrée sur vos données (${formatCount(n)} ${plural(n, "impression", "impressions")})`;
}

/** Texte de l'infobulle qui explique la différence entre les deux courbes. */
export const CTR_CURVE_HELP =
  "Le taux de clic de chaque position sert à calculer la visibilité, le trafic estimé et la part de voix. Courbe calibrée : les taux réellement observés sur votre site dans Google (90 derniers jours, hors recherches sur votre marque). Courbe standard : une moyenne du marché, utilisée tant que vos données ne suffisent pas.";

/** Mention courte d'un trafic estimé calculé avec les impressions Google faute de volume connu. */
export const IMPRESSIONS_MENTION = "d'après vos impressions Google";

/** Détail d'un mot-clé estimé d'après ses impressions (infobulle, lecteurs d'écran) ; null si la demande vient du volume ou manque. */
export function impressionDemandTitle(impressionDemand: number | null | undefined): string | null {
  if (impressionDemand == null || !(impressionDemand > 0)) return null;
  return `Volume de recherche inconnu : estimation d'après vos ${formatCount(impressionDemand)} ${plural(impressionDemand, "impression", "impressions")} Google par mois sur cette requête exacte.`;
}

/** Indication sous l'indicateur « Trafic estimé » : une partie (ou la totalité) vient des impressions Google ; undefined sinon. */
export function trafficHint(coverage: DemandCoverage | null | undefined): string | undefined {
  if (!coverage || coverage.fromImpressions === 0) return undefined;
  return coverage.withVolume === 0 ? "D'après vos impressions Google" : "En partie d'après vos impressions Google";
}

/** « 3 mots-clés sans donnée de demande ne comptent pas dans ce total. » ; null si tous ont une demande (ou si l'information manque). */
export function missingDemandSentence(coverage: DemandCoverage | null | undefined): string | null {
  const n = coverage?.withoutDemand ?? 0;
  if (n <= 0) return null;
  return n > 1
    ? `${formatCount(n)} mots-clés sans donnée de demande (ni volume de recherche, ni impressions Google) ne comptent pas dans le trafic estimé.`
    : "1 mot-clé sans donnée de demande (ni volume de recherche, ni impressions Google) ne compte pas dans le trafic estimé.";
}

/** « Trafic estimé d'après vos impressions Google pour 2 mots-clés sans volume de recherche connu. » ; null si aucun. */
export function impressionsSentence(coverage: DemandCoverage | null | undefined): string | null {
  const n = coverage?.fromImpressions ?? 0;
  if (n <= 0) return null;
  return `Trafic estimé d'après vos impressions Google pour ${formatCount(n)} ${plural(n, "mot-clé", "mots-clés")} sans volume de recherche connu.`;
}

/** Texte d'aide de l'indicateur « Trafic estimé » (Paysage). */
export const TRAFFIC_HELP =
  "Nombre de visites mensuelles que vos positions devraient apporter : demande × taux de clic de la position. La demande est le volume de recherche ; à défaut, vos impressions Google sur la requête exacte (28 derniers jours, ramenées au mois). C'est une estimation, pas une mesure.";

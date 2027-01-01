import { formatUsd, formatUsdRound } from "@/components/seo/concurrents/usd";
import { alertLabel, monthLabel, type SpendAlertLevel, type SpendSummary } from "@/lib/seo/spend-summary-core";

/** Textes et choix visuels du compteur de dépense DataForSEO : logique pure, testée sans rendu. */

/** « 12,50 $ dépensés sur 50 $ ce mois-ci » */
export function spentSentence(s: Pick<SpendSummary, "spentUsd" | "capUsd">): string {
  return `${formatUsd(s.spentUsd)} dépensés sur ${formatUsdRound(s.capUsd)} ce mois-ci`;
}

/** « Il reste 37,50 $ ce mois-ci » ou « Plafond atteint : plus rien à dépenser ce mois-ci ». */
export function remainingSentence(s: Pick<SpendSummary, "remainingUsd" | "alertLevel">): string {
  return s.alertLevel === "cap_reached" ? "Plafond atteint : plus rien à dépenser ce mois-ci" : `Il reste ${formatUsd(s.remainingUsd)} ce mois-ci`;
}

/** Message d'état affiché sous la barre, ou null s'il n'y a rien à dire de plus. */
export function stateMessage(s: SpendSummary): string | null {
  if (s.collection.state === "not_configured") return null; // le bloc « non configuré » prend le relais
  if (s.alertLevel === "cap_reached") return "En pause : plafond atteint, reprise le mois prochain. Les positions déjà relevées restent consultables.";
  if (s.collection.state === "no_keywords") return s.collection.message;
  return null;
}

/** Ton de la barre de progression selon le niveau d'alerte. */
export function progressTone(level: SpendAlertLevel): "default" | "warning" | "error" {
  return level === "cap_reached" ? "error" : level === "warning" ? "warning" : "default";
}

export function alertTextClass(level: SpendAlertLevel): string {
  return level === "cap_reached" ? "text-destructive" : level === "warning" ? "text-warning" : "text-muted-foreground";
}

/** Mot affiché quand le plafond approche ou est atteint (jamais la couleur seule). */
export function alertWord(level: SpendAlertLevel): string | null {
  return level === "cap_reached" ? "Plafond atteint" : level === "warning" ? "Proche du plafond" : null;
}

/** Libellé accessible de la barre de progression. */
export function progressLabel(s: Pick<SpendSummary, "month" | "alertLevel">): string {
  return `Dépense DataForSEO de ${monthLabel(s.month)} : ${alertLabel(s.alertLevel).toLowerCase()}`;
}

/** Texte lu par un lecteur d'écran pour la valeur de la barre (« 12,50 $ sur 50 $ (25 %) »). */
export function progressValueText(s: Pick<SpendSummary, "spentUsd" | "capUsd" | "percentUsed">): string {
  return `${formatUsd(s.spentUsd)} sur ${formatUsdRound(s.capUsd)} (${String(s.percentUsed).replace(".", ",")} %)`;
}

/** Ligne de coût prévisionnel : « Environ 5,22 $ par mois pour 100 mots-clés suivis (ce site : 2,10 $) ». */
export function forecastSentence(f: SpendSummary["forecast"]): string {
  const n = f.trackedKeywords;
  const base = `Environ ${formatUsd(f.totalUsd)} par mois pour ${n} mot${n > 1 ? "s" : ""}-clé${n > 1 ? "s" : ""} suivi${n > 1 ? "s" : ""}`;
  return f.siteUsd === null ? base : `${base} (ce site : ${formatUsd(f.siteUsd)})`;
}

/** Ce que couvre l'estimation, à dire explicitement. */
export function forecastCoverage(devices: number): string {
  const d = devices > 1 ? `${devices} appareils (ordinateur et mobile)` : "1 appareil";
  return `L'estimation couvre les relevés hebdomadaires sur ${d} (environ 4,33 semaines par mois) et l'actualisation mensuelle des métriques de mots-clés. Les analyses de concurrents ne sont pas comptées.`;
}

export const CAP_HELP =
  "Le plafond mensuel est appliqué par le dashboard : une fois atteint, plus aucun relevé n'est lancé jusqu'au mois suivant. Les montants affichés sont ceux enregistrés par le dashboard, pas la facture DataForSEO.";

export const ESTIMATE_HELP =
  "Estimation, pas facturation : mots-clés suivis × appareils × 4,33 semaines × 0,0066 $ par relevé, plus les métriques mensuelles. La facture réelle peut différer.";

export const NOT_CONFIGURED_TITLE = "DataForSEO n'est pas configuré";
export const NOT_CONFIGURED_TEXT =
  "Pour lancer les relevés, la personne qui installe l'application doit renseigner l'identifiant et le mot de passe du compte DataForSEO sur le serveur, puis redémarrer le tableau de bord. Aucune valeur n'est affichée ici.";

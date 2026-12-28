/**
 * Logique pure des composants de liste et de détail du superviseur (aucun React) : coût, durée et résumé d'une exécution,
 * troncature d'adresse, ligne de métadonnées d'une carte. Testée dans list-components.test.ts.
 */
import { DISMISS_REASON_MAX_CHARS, EFFORT_LABELS, KIND_LABELS, SOURCE_LABELS } from "@/lib/seo/superviseur/types";
import { ageLabel, dateTimeLabel, seenLabel } from "./logic";
import type { FusionDto, RecommendationDto } from "./types";

/** Coût en dollars à la française (« 1,25 $ ») ; nul ou absent : chaîne vide. */
export function costLabel(costUsd: number | null | undefined): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd) || costUsd <= 0) return "";
  const digits = costUsd < 0.01 ? 4 : 2;
  const n = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(costUsd);
  return `${n.replace(/[  ]/g, " ")} $`;
}

/** Durée entre deux dates ISO : « 45 s », « 3 min 05 s », « 1 h 02 min » ; indéterminable : chaîne vide. */
export function durationLabel(startedAt: string, finishedAt: string | null | undefined): string {
  if (!finishedAt) return "";
  const ms = Date.parse(finishedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Adresse raccourcie pour l'affichage (le titre complet reste dans l'attribut `title`). */
export function truncateUrl(url: string, max = 60): string {
  const clean = url.trim().replace(/^https?:\/\/(www\.)?/i, "");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/** Effet attendu et risque d'une recommandation à décider, d'après son type (mêmes faits que `applyConfirmation`). */
export function decisionBrief(kind: RecommendationDto["kind"]): { effect: string; risk: string } {
  switch (kind) {
    case "CODE":
      return {
        effect: "Claude prépare la modification du site sur une branche à part et ouvre une proposition de modification (PR), testée sur un site de test.",
        risk: "Rien n'est mis en ligne tant que la proposition n'est pas fusionnée ; selon votre politique d'autonomie, la fusion peut aussi se faire automatiquement. Peut consommer du crédit Claude.",
      };
    case "WORDPRESS_DRAFT":
      return {
        effect: "Un texte est rédigé et déposé dans le WordPress du site, en brouillon, à relire et publier par vous.",
        risk: "Rien n'est publié. La rédaction utilise l'IA et peut entraîner un coût (plafond mensuel de rédaction respecté).",
      };
    case "EXTERNAL_AUTO":
      return {
        effect: "Le superviseur exécute lui-même l'action avec un service déjà connecté ; son déroulement est noté dans le journal.",
        risk: "La demande est mise en file après votre confirmation : elle démarre au prochain passage du programme de fond.",
      };
    case "EXTERNAL_MANUAL":
    default:
      return {
        effect: "La marche à suivre apparaît dans le détail ; c'est vous qui réalisez l'action.",
        risk: "Le superviseur ne fait rien à votre place.",
      };
  }
}

type ReleveRec = Pick<RecommendationDto, "source" | "title" | "detail">;

/**
 * Cette action automatique est-elle un relevé de positions (payant) ? Même règle que `classifyAuto`
 * (src/lib/seo/superviseur/executeurs/auto.ts, non importable côté navigateur) ; l'accord est vérifié par un test.
 */
export function estRelevePositions(rec: ReleveRec): boolean {
  const text = `${rec.title} ${rec.detail}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return rec.source === "POSITIONS" || /position|classement/.test(text);
}

/** Résumé de la confirmation « Appliquer » : proposition de modification, mise en ligne, coût. Seulement ce que le code garantit. */
export function applySummary(kind: RecommendationDto["kind"], rec?: ReleveRec): { terme: string; valeur: string }[] {
  switch (kind) {
    case "CODE":
      return [
        { terme: "Proposition de modification (PR)", valeur: "Oui, ouverte sur GitHub" },
        { terme: "Mise en ligne", valeur: "Seulement après fusion (automatique ou non, selon votre politique d'autonomie)" },
        { terme: "Coût", valeur: "Peut consommer du crédit Claude" },
      ];
    case "WORDPRESS_DRAFT":
      return [
        { terme: "Publication", valeur: "Aucune : brouillon uniquement" },
        { terme: "Coût", valeur: "La rédaction par l'IA peut entraîner un coût" },
      ];
    case "EXTERNAL_AUTO":
      return [
        { terme: "Mise en file", valeur: "Démarre au prochain passage du programme de fond" },
        { terme: "Coût", valeur: rec && estRelevePositions(rec) ? "Relevé payant" : "non estimé ici" },
      ];
    case "EXTERNAL_MANUAL":
    default:
      return [{ terme: "Qui agit", valeur: "Vous ; le superviseur ne fait rien à votre place" }];
  }
}

/** Éléments de la ligne méta d'une carte, dans l'ordre d'affichage (effort, type, source, ancienneté, nombre de vues). */
export function metaItems(rec: Pick<RecommendationDto, "effort" | "kind" | "source" | "firstSeenAt" | "seenCount">, now: Date = new Date()): string[] {
  return [
    `Effort ${EFFORT_LABELS[rec.effort].toLowerCase()}`,
    KIND_LABELS[rec.kind],
    SOURCE_LABELS[rec.source],
    `Détectée ${ageLabel(rec.firstSeenAt, now)}`,
    seenLabel(rec.seenCount),
  ];
}

/** Libellé complet d'un bouton d'action, qui nomme la recommandation (« Appliquer : <titre> »). */
export const actionAriaLabel = (verb: string, title: string): string => `${verb} : ${title}`;

/** Compteur du motif de rejet : « 12 / 500 ». */
export function reasonCounter(text: string): string {
  return `${text.length} / ${DISMISS_REASON_MAX_CHARS}`;
}

/**
 * Adresse de la branche d'intégration sur GitHub, déduite de l'adresse de la pull request
 * (https://github.com/<owner>/<repo>/pull/N). Renvoie null quand elle ne peut pas être construite sans risque :
 * hôte autre que github.com, protocole autre que https, nom de branche vide, avec « .. », espace ou caractère de contrôle.
 */
export function integrationBranchUrl(prUrl: string | null | undefined, branch: string | null | undefined): string | null {
  if (!prUrl || !branch) return null;
  if (branch.includes("..") || /[\s\u0000-\u001f\u007f\\]/.test(branch)) return null;
  const segments = branch.split("/");
  if (segments.some((s) => s === "" || s === ".")) return null;
  let url: URL;
  try {
    url = new URL(prUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.port) return null;
  const m = /^\/([^/]+)\/([^/]+)\/pull\/\d+\/?$/.exec(url.pathname);
  if (!m) return null;
  return `https://github.com/${m[1]}/${m[2]}/tree/${segments.map(encodeURIComponent).join("/")}`;
}

/**
 * Lignes de la section « Fusion » (terme, valeur, police mono ou non), dans l'ordre d'affichage.
 * Date seulement quand elle est connue (jamais pour « en cours de synchronisation ») ; commit sur 7 caractères.
 */
export function fusionLines(fusion: FusionDto): { terme: string; valeur: string; mono?: boolean }[] {
  const lignes: { terme: string; valeur: string; mono?: boolean }[] = [];
  if (fusion.origine !== "INCONNUE" && fusion.le) lignes.push({ terme: "Fusionnée le", valeur: dateTimeLabel(fusion.le) });
  lignes.push({ terme: fusion.origine === "INCONNUE" ? "Auteur" : "Par", valeur: fusion.libelle });
  if (fusion.commit) lignes.push({ terme: "Commit", valeur: fusion.commit.slice(0, 7), mono: true });
  return lignes;
}

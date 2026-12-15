import { RANK_DEVICE_LABELS, type RankDevice } from "@/lib/seo/rank-types";
import { comparerTop10, resumerComparaison, trouverRelevePrecedent, type ComparaisonTop10 } from "@/lib/seo/serp-historique/comparaison";
import type { LectureTop10 } from "@/lib/seo/serp-historique/lecture";
import type { ResultatReleveTop10 } from "@/lib/seo/serp-historique/releve-maintenant";
import { LIBELLES_BLOC_SERP, estTypeBlocSerp, type BlocSerp, type ModeTop10, type ReleveTop10, type ResultatTop10 } from "@/lib/seo/serp-historique/types";
import { formatDateTimeFr, formatUsd } from "../overview/releve-logic";

/** Fonctions PURES de l'onglet « Top 10 » d'un mot-clé (aucun accès réseau ni DOM). */

export { formatDateTimeFr, formatUsd };

export const SEMAINES_AFFICHEES = 12;
/** Relecture automatique après un lancement : toutes les 8 s pendant 3 minutes. */
export const RELECTURE_INTERVALLE_MS = 8_000;
export const RELECTURE_DUREE_MS = 180_000;

// ─────────────────────────────────────────────────────────────
// Domaines et mise en évidence
// ─────────────────────────────────────────────────────────────

/** Minuscules, sans protocole, sans « www. », sans chemin. */
export function normaliserDomaine(d: string | null | undefined): string {
  return (d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
}

export type ClasseLigne = "site" | "concurrent" | "neutre";

export const LIBELLES_CLASSE: Record<Exclude<ClasseLigne, "neutre">, string> = { site: "Votre site", concurrent: "Concurrent" };

export function classerDomaine(domaine: string, domainesSite: readonly string[], concurrents: readonly string[]): ClasseLigne {
  const d = normaliserDomaine(domaine);
  if (d === "") return "neutre";
  if (domainesSite.some((s) => normaliserDomaine(s) === d)) return "site";
  if (concurrents.some((c) => normaliserDomaine(c) === d)) return "concurrent";
  return "neutre";
}

// ─────────────────────────────────────────────────────────────
// Libellés
// ─────────────────────────────────────────────────────────────

export function libelleRang(position: number): string {
  return `n° ${position}`;
}

export function libelleRangAbsolu(rang: number | null): string {
  return rang === null ? "" : `Rang ${rang} sur la page`;
}

export function libelleBloc(type: string): string {
  return estTypeBlocSerp(type) ? LIBELLES_BLOC_SERP[type] : type;
}

export function libelleBlocAvecRang(bloc: BlocSerp): string {
  return bloc.rang === null ? libelleBloc(bloc.type) : `${libelleBloc(bloc.type)} (rang ${bloc.rang})`;
}

export function libelleAppareil(appareil: RankDevice): string {
  return RANK_DEVICE_LABELS[appareil];
}

/** « 18 nov. à 14:32 », suivi de « (réduit) » pour un relevé d'avant ce chantier. */
export function libelleReleve(r: Pick<ReleveTop10, "date" | "detail">): string {
  const date = formatDateTimeFr(r.date) || r.date;
  return r.detail === "reduit" ? `${date} (réduit)` : date;
}

/** Adresse sûre à relier : uniquement http(s). Sinon null (le texte est alors affiché sans lien). */
export function lienSur(url: string | null | undefined): string | null {
  if (!url) return null;
  const t = url.trim();
  return /^https?:\/\/\S+$/i.test(t) ? t : null;
}

// ─────────────────────────────────────────────────────────────
// Tableau
// ─────────────────────────────────────────────────────────────

export interface LigneTop10 {
  resultat: ResultatTop10;
  classe: ClasseLigne;
  /** Blocs de la page situés juste avant ce résultat (rang absolu connu), libellés. */
  blocsAvant: string[];
}

/** Lignes du tableau, triées par position ; chaque ligne porte sa classe et les blocs intercalés avant elle. */
export function lignesTableau(releve: Pick<ReleveTop10, "top10" | "blocs">, domainesSite: readonly string[], concurrents: readonly string[]): LigneTop10[] {
  const tries = [...releve.top10].sort((a, b) => a.position - b.position);
  const blocsAvecRang = releve.blocs.filter((b): b is BlocSerp & { rang: number } => b.rang !== null);
  let precedent = 0;
  return tries.map((resultat) => {
    const rang = resultat.rangAbsolu;
    let blocsAvant: string[] = [];
    if (rang !== null) {
      blocsAvant = blocsAvecRang
        .filter((b) => b.rang > precedent && b.rang < rang)
        .sort((a, b) => a.rang - b.rang)
        .map((b) => libelleBloc(b.type));
      precedent = rang;
    }
    return { resultat, classe: classerDomaine(resultat.domaine, domainesSite, concurrents), blocsAvant };
  });
}

/** Blocs de la page, du premier au dernier (rang inconnu à la fin), sans doublon exact. */
export function blocsOrdonnes(blocs: readonly BlocSerp[]): BlocSerp[] {
  return [...blocs].sort((a, b) => (a.rang ?? Number.MAX_SAFE_INTEGER) - (b.rang ?? Number.MAX_SAFE_INTEGER));
}

// ─────────────────────────────────────────────────────────────
// Sélection des relevés
// ─────────────────────────────────────────────────────────────

/** Clé stable d'un relevé (date + appareil + lieu). */
export function cleReleve(r: Pick<ReleveTop10, "date" | "appareil" | "codeLieu">): string {
  return `${r.date}|${r.appareil}|${r.codeLieu}`;
}

/** Relevés de l'appareil, du plus récent au plus ancien (ordre de la lecture conservé). */
export function relevesDeLAppareil(releves: readonly ReleveTop10[], appareil: RankDevice): ReleveTop10[] {
  return releves.filter((r) => r.appareil === appareil);
}

/** Dates disponibles pour un appareil : {cle, libelle, detail}. */
export function datesDisponibles(releves: readonly ReleveTop10[], appareil: RankDevice): { cle: string; libelle: string; detail: ReleveTop10["detail"] }[] {
  return relevesDeLAppareil(releves, appareil).map((r) => ({ cle: cleReleve(r), libelle: libelleReleve(r), detail: r.detail }));
}

export interface SelectionReleves {
  /** Relevé affiché dans le tableau. */
  affiche: ReleveTop10 | null;
  /** Comparaison : relevé d'avant et relevé d'après (le plus récent des deux). */
  avant: ReleveTop10 | null;
  apres: ReleveTop10 | null;
}

/**
 * Relevé affiché : celui de `cleAffichee` s'il existe pour l'appareil, sinon le plus récent.
 * Comparaison : par défaut le plus récent contre le précédent de même appareil ET même lieu ; si l'utilisateur a choisi deux dates
 * (`cleAvant`, `cleApres`), ces dates sont comparées, la plus récente comptant pour « après ». Une clé inconnue retombe sur le défaut.
 */
export function selectionnerReleves(
  releves: readonly ReleveTop10[],
  appareil: RankDevice,
  choix: { cleAffichee?: string | null; cleAvant?: string | null; cleApres?: string | null } = {},
): SelectionReleves {
  const liste = relevesDeLAppareil(releves, appareil);
  const parCle = (cle: string | null | undefined) => (cle ? (liste.find((r) => cleReleve(r) === cle) ?? null) : null);
  const affiche = parCle(choix.cleAffichee) ?? liste[0] ?? null;

  const choisiAvant = parCle(choix.cleAvant);
  const choisiApres = parCle(choix.cleApres);
  if (choisiAvant && choisiApres && choisiAvant !== choisiApres) {
    const [ancien, recent] = Date.parse(choisiAvant.date) <= Date.parse(choisiApres.date) ? [choisiAvant, choisiApres] : [choisiApres, choisiAvant];
    return { affiche, avant: ancien, apres: recent };
  }
  const recent = choisiApres ?? liste[0] ?? null;
  const idx = recent ? releves.indexOf(recent) : -1;
  const precedent = choisiAvant && choisiAvant !== recent ? choisiAvant : idx >= 0 ? trouverRelevePrecedent(releves, idx) : null;
  return { affiche, avant: precedent, apres: recent };
}

export function comparerSelection(sel: Pick<SelectionReleves, "avant" | "apres">): { comparaison: ComparaisonTop10; phrase: string } | null {
  if (!sel.avant || !sel.apres) return null;
  const comparaison = comparerTop10(sel.avant, sel.apres);
  return { comparaison, phrase: resumerComparaison(comparaison) };
}

// ─────────────────────────────────────────────────────────────
// État de la vue
// ─────────────────────────────────────────────────────────────

export type EtatVue = "chargement" | "erreur" | "vide" | "donnees";

export function etatVue(opts: { chargement: boolean; erreur: string | null; releves: readonly ReleveTop10[] | null }): EtatVue {
  if (opts.erreur) return "erreur";
  if (opts.chargement && opts.releves === null) return "chargement";
  if (!opts.releves || opts.releves.length === 0) return "vide";
  return "donnees";
}

export function messageVide(reglage: ModeTop10 | null): string {
  const base = "Aucun relevé du top 10 pour ce mot-clé sur cet appareil.";
  if (reglage === "desactive") return `${base} L'enregistrement du top 10 est désactivé pour ce site : changez le réglage ci-dessous ou lancez un relevé maintenant.`;
  if (reglage === "prioritaires_et_chutes") {
    return `${base} Le prochain relevé de position l'enregistrera si ce mot-clé est prioritaire ou en forte baisse ; vous pouvez aussi lancer un relevé maintenant.`;
  }
  return `${base} Le prochain relevé de position l'enregistrera automatiquement ; vous pouvez aussi lancer un relevé maintenant.`;
}

export const MESSAGE_RELEVE_REDUIT =
  "Relevé réduit : ce relevé date d'avant l'enregistrement détaillé du top 10. Seuls les domaines et les adresses sont connus, sans titre, extrait ni blocs complets. Toute comparaison avec ce relevé est partielle.";

export function estReduit(r: Pick<ReleveTop10, "detail"> | null | undefined): boolean {
  return r?.detail === "reduit";
}

export const MENTION_COUT_ENREGISTREMENT = "L'enregistrement du top 10 ne coûte rien de plus que le relevé de position : il utilise la même réponse.";

// ─────────────────────────────────────────────────────────────
// Devis du relevé à la demande
// ─────────────────────────────────────────────────────────────

const pluriel = (n: number, s: string, p: string) => `${n} ${n > 1 ? p : s}`;

/** « 2 tâches (ordinateur et mobile) pour 0,012 $ ; solde du plafond du mois : 41,20 $ sur 50 $. » */
export function phraseDevis(res: Pick<ResultatReleveTop10, "devis">): string {
  const d = res.devis;
  const appareils = d.appareils.map((a) => RANK_DEVICE_LABELS[a].toLowerCase()).join(" et ");
  const taches = pluriel(d.taches, "tâche", "tâches") + (appareils ? ` (${appareils})` : "");
  const cap = Number.isInteger(d.capUsd) ? formatUsd(d.capUsd).replace(",00", "") : formatUsd(d.capUsd);
  return `${taches} pour ${formatUsd(d.coutTotalUsd)} ; solde du plafond du mois : ${formatUsd(d.budgetRestantUsd)} sur ${cap}.`;
}

export function avertissementPlafond(res: Pick<ResultatReleveTop10, "devis">): string | null {
  const d = res.devis;
  if (!d.depasseLePlafond) return null;
  return d.tachesDansLeBudget < d.taches
    ? `Le plafond du mois ne couvre que ${d.tachesDansLeBudget} tâche${d.tachesDansLeBudget > 1 ? "s" : ""} sur ${d.taches} : le relevé sera incomplet.`
    : "Le plafond du mois est atteint ou dépassé.";
}

export function libelleConfirmation(res: Pick<ResultatReleveTop10, "devis">): string {
  return `Confirmer et lancer (${formatUsd(res.devis.coutTotalUsd)})`;
}

/** Vrai quand le devis peut être confirmé : au moins une tâche à envoyer. */
export function devisConfirmable(res: Pick<ResultatReleveTop10, "statut" | "devis">): boolean {
  return res.statut === "devis" && res.devis.taches > 0;
}

export function messageSucces(res: Pick<ResultatReleveTop10, "devis">): string {
  const n = res.devis.taches;
  return `Relevé du top 10 lancé (${pluriel(n, "tâche", "tâches")}). Les résultats arrivent dans quelques minutes.`;
}

export type { LectureTop10 };

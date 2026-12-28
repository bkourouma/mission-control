/**
 * Logique pure de l'écran « Automatisations » du centre de pilotage (aucun React, aucun appel réseau).
 *
 * Règles métier (voir `src/lib/seo/superviseur/centre/types.ts`) :
 * - H1 : une action GRATUITE `automatisable` est active par défaut pour tous les sites.
 * - H2 : une action PAYANTE ne tourne seule que si la règle est active ET que le plafond `maxCostUsd` est > 0.
 * - H3 : relance automatique après échec (gratuites et payantes), 2 par défaut, réglable de 0 à 5.
 * - Une règle de site remplace la règle globale.
 */
import type { RegleBody } from "@/lib/seo/superviseur/centre/schemas";
import {
  CENTRE_SITE_GLOBAL,
  type CentreActionDef,
  type CentreActionId,
  type CentreCout,
  type CentreRegleAuto,
} from "@/lib/seo/superviseur/centre/types";

/** Partie du registre utile à cet écran (le registre complet et le DTO du serveur la satisfont). */
export type DefAuto = Pick<CentreActionDef, "id" | "libelle" | "cout" | "automatisable" | "intervalleParDefautHeures">;

/** Clé react-query des règles d'automatisation. */
export const REGLES_QUERY_KEY = ["seo", "superviseur", "centre", "regles"] as const;

export const HEURES_MIN = 1;
export const HEURES_MAX = 8760;
export const RELANCES_MIN = 0;
export const RELANCES_MAX = 5;
export const RELANCES_PAR_DEFAUT = 2;
export const PLAFOND_MAX_USD = 10_000;

/* ------------------------------------------------------------------ fréquences */

export interface FrequenceOption {
  /** Valeur du sélecteur (nombre d'heures en texte). */
  value: string;
  heures: number;
  libelle: string;
}

export const FREQUENCE_PERSO = "perso";

export const FREQUENCES: readonly FrequenceOption[] = [
  { value: "6", heures: 6, libelle: "Toutes les 6 h" },
  { value: "12", heures: 12, libelle: "Toutes les 12 h" },
  { value: "24", heures: 24, libelle: "Chaque jour" },
  { value: "168", heures: 168, libelle: "Chaque semaine" },
  { value: "336", heures: 336, libelle: "Toutes les 2 semaines" },
  { value: "720", heures: 720, libelle: "Chaque mois" },
];

/** Libellé lisible d'un intervalle en heures. */
export function libelleFrequence(heures: number): string {
  const connue = FREQUENCES.find((f) => f.heures === heures);
  return connue ? connue.libelle : `Toutes les ${heures} h`;
}

/** Valeur du sélecteur pour un intervalle : une fréquence connue, sinon « perso ». */
export function frequenceVersSelection(heures: number): string {
  const connue = FREQUENCES.find((f) => f.heures === heures);
  return connue ? connue.value : FREQUENCE_PERSO;
}

/** Entier d'heures entre 1 et 8760, sinon `null`. */
export function parseHeures(texte: string): number | null {
  const t = texte.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) && n >= HEURES_MIN && n <= HEURES_MAX ? n : null;
}

/** Montant en dollars saisi (virgule ou point) ; `null` si vide ou illisible (la valeur peut être ≤ 0). */
export function parsePlafond(texte: string): number | null {
  const t = texte.trim().replace(",", ".");
  if (t === "" || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/* ------------------------------------------------------------------ coûts */

export const estPayante = (cout: CentreCout): boolean => cout !== "GRATUIT";

const LIBELLES_COUT: Record<CentreCout, string> = { GRATUIT: "Gratuit", DATAFORSEO: "DataForSEO", IA: "IA", CLAUDE: "Claude" };
export const libelleCout = (cout: CentreCout): string => LIBELLES_COUT[cout];

export type VarianteBadgeCout = "secondary" | "outline";
export const varianteBadgeCout = (cout: CentreCout): VarianteBadgeCout => (cout === "GRATUIT" ? "secondary" : "outline");

/* ------------------------------------------------------------------ règles par défaut et fusion */

export type OrigineRegle = "site" | "globale" | "defaut";

export const libelleOrigine = (o: OrigineRegle): string =>
  o === "site" ? "Règle du site" : o === "globale" ? "Règle globale" : "Réglage par défaut";

/** Règle appliquée quand rien n'est enregistré (H1 : gratuite active ; H2 : payante inactive ; H3 : relance, 2 fois). */
export function regleParDefaut(def: DefAuto, siteId: string | null = null): CentreRegleAuto {
  return {
    siteId,
    actionId: def.id,
    active: !estPayante(def.cout),
    intervalleHeures: def.intervalleParDefautHeures,
    relanceAuto: true,
    maxRelances: RELANCES_PAR_DEFAUT,
    prochaineExecution: null,
    derniereExecution: null,
    echecsConsecutifs: 0,
  };
}

export const estGlobale = (r: Pick<CentreRegleAuto, "siteId">): boolean => r.siteId === null || r.siteId === CENTRE_SITE_GLOBAL;

export interface RegleEffective {
  regle: CentreRegleAuto;
  origine: OrigineRegle;
}

/** Règle effective : celle du site si elle existe, sinon la globale, sinon le réglage par défaut. */
export function fusionnerRegle(globale: CentreRegleAuto | undefined, site: CentreRegleAuto | undefined, def: DefAuto): RegleEffective {
  if (site) return { regle: site, origine: "site" };
  if (globale) return { regle: globale, origine: "globale" };
  return { regle: regleParDefaut(def), origine: "defaut" };
}

/** Règle globale enregistrée d'une action. */
export function regleGlobaleDe(regles: readonly CentreRegleAuto[], actionId: CentreActionId): CentreRegleAuto | undefined {
  return regles.find((r) => r.actionId === actionId && estGlobale(r));
}

/** Règles propres à un site (exceptions), triées par site puis action. */
export function exceptionsDeSite(regles: readonly CentreRegleAuto[]): CentreRegleAuto[] {
  return regles
    .filter((r) => !estGlobale(r))
    .sort((a, b) => String(a.siteId).localeCompare(String(b.siteId)) || a.actionId.localeCompare(b.actionId));
}

/** Actions automatisables pour lesquelles ce site n'a pas encore d'exception. */
export function actionsDisponiblesPourSite(regles: readonly CentreRegleAuto[], siteId: string, defs: readonly DefAuto[]): DefAuto[] {
  const prises = new Set(regles.filter((r) => r.siteId === siteId).map((r) => r.actionId));
  return defs.filter((d) => d.automatisable && !prises.has(d.id));
}

/** Insère ou remplace une règle (même site + action) dans la liste en cache. */
export function remplacerRegle(regles: readonly CentreRegleAuto[], nouvelle: CentreRegleAuto): CentreRegleAuto[] {
  const memeCle = (r: CentreRegleAuto) => r.actionId === nouvelle.actionId && estGlobale(r) === estGlobale(nouvelle) && (estGlobale(r) || r.siteId === nouvelle.siteId);
  const reste = regles.filter((r) => !memeCle(r));
  return [...reste, nouvelle];
}

/** Retire la règle correspondante (même action + même site, ou globale si `siteId` est null) de la liste en cache. */
export function retirerRegle(regles: readonly CentreRegleAuto[], actionId: string, siteId: string | null): CentreRegleAuto[] {
  const cibleGlobale = siteId === null || siteId === CENTRE_SITE_GLOBAL;
  return regles.filter((r) => !(r.actionId === actionId && (cibleGlobale ? estGlobale(r) : r.siteId === siteId)));
}

/* ------------------------------------------------------------------ brouillon de formulaire */

export interface FormRegle {
  active: boolean;
  /** Valeur du sélecteur de fréquence : heures en texte ou « perso ». */
  frequence: string;
  /** Saisie libre en heures, utilisée quand `frequence === "perso"`. */
  heuresPerso: string;
  /** Plafond en dollars, texte (vide = aucun). */
  plafond: string;
  relanceAuto: boolean;
  /** Nombre de relances, texte. */
  maxRelances: string;
}

export function regleVersForm(regle: CentreRegleAuto): FormRegle {
  const frequence = frequenceVersSelection(regle.intervalleHeures);
  return {
    active: regle.active,
    frequence,
    heuresPerso: frequence === FREQUENCE_PERSO ? String(regle.intervalleHeures) : "",
    plafond: typeof regle.maxCostUsd === "number" ? String(regle.maxCostUsd) : "",
    relanceAuto: regle.relanceAuto,
    maxRelances: String(regle.maxRelances),
  };
}

/** Intervalle en heures du brouillon, ou `null` s'il est invalide. */
export function heuresDuForm(form: FormRegle): number | null {
  return form.frequence === FREQUENCE_PERSO ? parseHeures(form.heuresPerso) : parseHeures(form.frequence);
}

function parseRelances(texte: string): number | null {
  const t = texte.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= RELANCES_MIN && n <= RELANCES_MAX ? n : null;
}

export interface ErreursForm {
  intervalle?: string;
  plafond?: string;
  relances?: string;
  activation?: string;
}

export const aDesErreurs = (e: ErreursForm): boolean => Object.keys(e).length > 0;

/** Plafond valide : nombre strictement positif et au plus 10 000 $. */
function plafondValide(texte: string): boolean {
  const n = parsePlafond(texte);
  return n !== null && n > 0 && n <= PLAFOND_MAX_USD;
}

/** Vrai si l'interrupteur peut être mis sur « actif » (gratuite : toujours ; payante : plafond valide). */
export function peutActiver(form: FormRegle, def: DefAuto): boolean {
  return !estPayante(def.cout) || plafondValide(form.plafond);
}

export function messageBlocageActivation(def: DefAuto): string {
  return estPayante(def.cout)
    ? `Cette action est payante (${libelleCout(def.cout)}) : fixez d'abord un plafond en dollars supérieur à 0 pour pouvoir l'activer.`
    : "";
}

/** Erreurs par champ ; vide = le brouillon peut être enregistré. */
export function validerForm(form: FormRegle, def: DefAuto): ErreursForm {
  const erreurs: ErreursForm = {};
  if (heuresDuForm(form) === null) {
    erreurs.intervalle = form.frequence === FREQUENCE_PERSO ? `Saisissez un nombre entier d'heures, de ${HEURES_MIN} à ${HEURES_MAX}.` : "Choisissez une fréquence.";
  }
  // Relance désactivée : le nombre de relances est sans effet, on ne le valide pas.
  if (form.relanceAuto && parseRelances(form.maxRelances) === null) {
    erreurs.relances = `Le nombre de relances doit être un entier de ${RELANCES_MIN} à ${RELANCES_MAX}.`;
  }
  if (estPayante(def.cout)) {
    const brut = form.plafond.trim();
    if (brut !== "" && !plafondValide(form.plafond)) {
      erreurs.plafond = `Le plafond doit être un nombre supérieur à 0 (et au plus ${PLAFOND_MAX_USD.toLocaleString("fr-FR")} $).`;
    } else if (form.active && brut === "") {
      erreurs.activation = messageBlocageActivation(def);
    }
  }
  return erreurs;
}

/** Corps de `PUT .../centre/regles`. Gratuite : `maxCostUsd` nul ; payante : le plafond saisi ou nul s'il est vide. */
export function formVersCorps(siteId: string | null, actionId: CentreActionId, form: FormRegle, def: DefAuto): RegleBody {
  const plafond = parsePlafond(form.plafond);
  return {
    siteId,
    actionId,
    active: form.active,
    intervalleHeures: heuresDuForm(form) ?? def.intervalleParDefautHeures,
    maxCostUsd: estPayante(def.cout) ? plafond : null,
    relanceAuto: form.relanceAuto,
    maxRelances: parseRelances(form.maxRelances) ?? RELANCES_PAR_DEFAUT,
  };
}

/** Vrai si le brouillon diffère de l'état initial (les fréquences sont comparées en heures). */
export function aChange(initial: FormRegle, form: FormRegle): boolean {
  const cle = (f: FormRegle) =>
    JSON.stringify([
      f.active,
      heuresDuForm(f) ?? `?${f.frequence}:${f.heuresPerso.trim()}`,
      parsePlafond(f.plafond) ?? `?${f.plafond.trim()}`,
      f.relanceAuto,
      f.relanceAuto ? f.maxRelances.trim() : "",
    ]);
  return cle(initial) !== cle(form);
}

/* ------------------------------------------------------------------ effet d'une règle, en clair */

/** Ce que fera la règle telle qu'elle est réglée à l'écran. `portee` : « sur tous vos sites », « sur Mon site »… */
export function resumeEffet(form: FormRegle, def: DefAuto, portee: string): string {
  if (!form.active) return `Désactivée : rien ne se lance tout seul ${portee}. Le lancement à la main reste possible dans l'onglet Pilotage.`;
  const heures = heuresDuForm(form);
  if (heures === null) return "Active : choisissez une fréquence valide.";
  if (!peutActiver(form, def)) return "À l'arrêt tant qu'aucun plafond de dépense n'est fixé.";
  const depense = estPayante(def.cout) ? `, avec au plus ${parsePlafond(form.plafond)!.toLocaleString("fr-FR")} $ de dépense par lancement` : "";
  const n = parseRelances(form.maxRelances);
  const relance = form.relanceAuto && n !== null && n > 0 ? `Après un échec, jusqu'à ${n} ${n > 1 ? "nouveaux essais" : "nouvel essai"}.` : "Pas de nouvel essai après un échec.";
  return `Active : se lance toute seule, ${libelleFrequence(heures).toLowerCase()}, ${portee}${depense}. ${relance}`;
}

/* ------------------------------------------------------------------ actions gérées ailleurs */

export const EXPLICATIONS_NON_AUTOMATISABLES: Record<string, string> = {
  PASSAGE_SUPERVISEUR: "Déjà exécuté chaque heure par le superviseur.",
  SEARCH_CONSOLE_SYNC: "Déjà synchronisée chaque heure automatiquement.",
  IDEES_ACTUALISER: "Déjà actualisées automatiquement, en arrière-plan.",
  AGENT_SEO: "Planifiée par l'autopilote de l'agent SEO.",
  RAPPORTS_PRODUIRE: "Chaque rapport a sa propre planification (rubrique Rapports du site).",
};

export const EXPLICATION_GENERIQUE = "Cette action est déjà gérée automatiquement par une autre tâche, elle n'a pas de règle ici.";

export function explicationNonAutomatisable(id: string): string {
  return EXPLICATIONS_NON_AUTOMATISABLES[id] ?? EXPLICATION_GENERIQUE;
}

/* ------------------------------------------------------------------ affichage */

const FORMAT_DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/** Date lisible en français, « — » si absente ou illisible. */
export function formatDateRegle(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : FORMAT_DATE.format(d);
}

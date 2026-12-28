/**
 * Logique pure de l'écran « Pilotage » du centre du superviseur SEO (lot C1) : regroupement des actions par rubrique,
 * compteurs, filtres, libellés, devis, découpage des lancements. Aucun import React ni navigateur : testable seul.
 */
import type {
  CentreActionDto,
  CentreActionEtat,
  CentreActionId,
  CentreCodeErreur,
  CentreDeclencheurClient,
  CentreDevis,
  CentreLancementResultat,
  CentreStatut,
} from "@/lib/seo/superviseur/centre/types";
import { echecNonRelancable } from "@/lib/seo/superviseur/centre/types";
import { ageLabel } from "../logic";
import { messageLisible, texteSansReglage } from "../messages-lisibles";
import { estNonLivre, messageErreur } from "./centre-erreurs";

// ── Types ────────────────────────────────────────────────────

/** Une ligne de la grille : un site. */
export interface SiteLigne {
  id: string;
  name: string;
  domain: string;
  /** Nom du dossier du site, s'il y en a un. */
  dossier: string | null;
}

/** Index des états : clé `siteId|actionId`. */
export type EtatIndex = ReadonlyMap<string, CentreActionEtat>;

export interface GroupeRubrique {
  id: string;
  libelle: string;
  actions: CentreActionDto[];
}

export interface FiltresPilotage {
  texte: string;
  problemesSeulement: boolean;
  /** Filtre posé par un des chiffres du haut (hors « En échec », porté par `problemesSeulement`). */
  statut?: Exclude<CleCompteur, "echecs"> | null;
}

export const FILTRES_PAR_DEFAUT: FiltresPilotage = { texte: "", problemesSeulement: false };

export interface Compteurs {
  enCours: number;
  echecs: number;
  jamais: number;
  indisponibles: number;
}

export type CleCompteur = keyof Compteurs;

// ── Erreurs ──────────────────────────────────────────────────

export const TEXTE_NON_LIVRE = "Cette fonction du centre de pilotage n'est pas encore en service.";

/** Précision ajoutée au devis de certaines actions (coût impossible à chiffrer à l'avance) ; `null` pour les autres. */
export function noteDevisAction(actionId: CentreActionId): string | null {
  return actionId === "AGENT_SEO" ? "Coût Claude non estimable à l'avance, couvert par le budget de l'agent SEO." : null;
}

/** Texte d'un échec d'appel du centre : message dédié si la fonction n'est pas livrée (501), message du serveur s'il est précis, sinon le repli. */
export function texteErreurCentre(err: unknown, repli: string): string {
  if (estNonLivre(err)) return TEXTE_NON_LIVRE;
  const message = messageErreur(err, repli);
  return /^Erreur \d+$/.test(message) ? repli : message;
}

// ── Index des états ──────────────────────────────────────────

export const cleEtat = (siteId: string, actionId: CentreActionId | string): string => `${siteId}|${actionId}`;

export function indexerEtats(etats: readonly CentreActionEtat[]): Map<string, CentreActionEtat> {
  const index = new Map<string, CentreActionEtat>();
  for (const e of etats) index.set(cleEtat(e.siteId, e.actionId), e);
  return index;
}

/** État d'une cellule ; absent = « jamais lancée ». */
export function etatCellule(index: EtatIndex, siteId: string, actionId: CentreActionId): CentreActionEtat {
  return index.get(cleEtat(siteId, actionId)) ?? { siteId, actionId, statut: "JAMAIS" };
}

// ── Regroupement par rubrique ────────────────────────────────

/** Rubriques du tableau, dans l'ordre d'affichage. */
export const RUBRIQUES_PILOTAGE: readonly { id: string; libelle: string; actions: readonly CentreActionId[] }[] = [
  { id: "audit", libelle: "Audit", actions: ["AUDIT_TECHNIQUE", "VITESSE_PAGESPEED"] },
  { id: "search-console", libelle: "Search Console", actions: ["SEARCH_CONSOLE_SYNC"] },
  { id: "positions", libelle: "Positions", actions: ["POSITIONS_RELEVE"] },
  { id: "visibilite-ia", libelle: "Visibilité IA", actions: ["VISIBILITE_IA"] },
  { id: "backlinks", libelle: "Backlinks", actions: ["BACKLINKS_RELEVE"] },
  { id: "contenu", libelle: "Contenu", actions: ["IDEES_ACTUALISER", "ORIGINALITE_PAGES"] },
  { id: "rapports", libelle: "Rapports", actions: ["RAPPORTS_PRODUIRE"] },
  { id: "agent", libelle: "Agent", actions: ["AGENT_SEO"] },
  { id: "superviseur", libelle: "Superviseur", actions: ["PASSAGE_SUPERVISEUR"] },
];

/** Regroupe les actions reçues du serveur par rubrique ; une action inconnue va dans « Autres ». Les groupes vides sont omis. */
export function regrouperParRubrique(actions: readonly CentreActionDto[]): GroupeRubrique[] {
  const parId = new Map(actions.map((a) => [a.id, a]));
  const vus = new Set<string>();
  const groupes: GroupeRubrique[] = [];
  for (const r of RUBRIQUES_PILOTAGE) {
    const liste = r.actions.map((id) => parId.get(id)).filter((a): a is CentreActionDto => Boolean(a));
    liste.forEach((a) => vus.add(a.id));
    if (liste.length > 0) groupes.push({ id: r.id, libelle: r.libelle, actions: liste });
  }
  const autres = actions.filter((a) => !vus.has(a.id));
  if (autres.length > 0) groupes.push({ id: "autres", libelle: "Autres", actions: autres });
  return groupes;
}

/** Valeur du sélecteur de rubrique qui affiche tout. */
export const RUBRIQUE_TOUTES = "toutes";

/** Rubriques à afficher ; « toutes » ou une rubrique disparue : tout. */
export function groupesAffiches(groupes: readonly GroupeRubrique[], rubrique: string): GroupeRubrique[] {
  const choisi = groupes.filter((g) => g.id === rubrique);
  return choisi.length > 0 ? choisi : [...groupes];
}

/**
 * Grille ou cartes selon la largeur du conteneur (classes `@container`, écrites en entier pour Tailwind). Une colonne fait au
 * moins 7 rem et la colonne « Site » 12 rem : la grille ne s'affiche que si tout tient sans défilement horizontal.
 */
export function affichagePilotage(nbActions: number): { grille: string; cartes: string } {
  if (nbActions <= 3) return { grille: "@[36rem]:block", cartes: "@[36rem]:hidden" };
  if (nbActions <= 6) return { grille: "@[56rem]:block", cartes: "@[56rem]:hidden" };
  if (nbActions <= 8) return { grille: "@[70rem]:block", cartes: "@[70rem]:hidden" };
  return { grille: "@[104rem]:block", cartes: "@[104rem]:hidden" };
}

/** Toutes les actions dans l'ordre d'affichage de la grille. */
export const actionsOrdonnees = (groupes: readonly GroupeRubrique[]): CentreActionDto[] => groupes.flatMap((g) => g.actions);

// ── Libellés ─────────────────────────────────────────────────

const LIBELLES_STATUT: Record<CentreStatut, string> = {
  JAMAIS: "Jamais lancée",
  EN_FILE: "En file",
  EN_COURS: "En cours",
  OK: "À jour",
  ECHEC: "Échec",
  INDISPONIBLE: "Indisponible",
};
export const libelleStatut = (s: CentreStatut): string => LIBELLES_STATUT[s];

export const estEnTravail = (s: CentreStatut): boolean => s === "EN_FILE" || s === "EN_COURS";

/** Libellé du bouton de lancement : « Relancer » après un échec (sauf échec à ne pas relancer), « Lancer » sinon. */
export const libelleLancer = (s: CentreStatut, message?: string | null): "Lancer" | "Relancer" =>
  s === "ECHEC" && !echecNonRelancable(message) ? "Relancer" : "Lancer";

/** Peut-on lancer l'action ? Non si indisponible ou déjà en file / en cours. */
export const peutLancer = (s: CentreStatut): boolean => s !== "INDISPONIBLE" && !estEnTravail(s);

/** Date relative de la dernière exécution (« il y a 3 h »), « Jamais » si aucune. */
export function dateRelative(etat: Pick<CentreActionEtat, "derniereExecution">, now: Date = new Date()): string {
  return etat.derniereExecution ? ageLabel(etat.derniereExecution, now) : "Jamais";
}

/** Raison d'indisponibilité ou dernier message, sans nom de réglage. */
export function detailCellule(etat: Pick<CentreActionEtat, "statut" | "raisonIndisponible" | "message">): string | null {
  const brut = etat.statut === "INDISPONIBLE" ? (etat.raisonIndisponible ?? etat.message) : etat.message;
  if (!brut) return null;
  return etat.statut === "INDISPONIBLE" || etat.statut === "ECHEC" ? messageLisible(brut) : texteSansReglage(brut);
}

/** Texte d'info-bulle : statut, date, puis message ou raison. */
export function texteInfoCellule(etat: CentreActionEtat, now: Date = new Date()): string {
  const parts = [libelleStatut(etat.statut)];
  if (etat.derniereExecution) parts.push(dateRelative(etat, now));
  const detail = detailCellule(etat);
  if (detail) parts.push(detail);
  return parts.join(" · ");
}

// ── Payant / devis ───────────────────────────────────────────

/** Action payante : coût non gratuit ou devis requis. Le devis est alors obligatoire avant lancement. */
export const estPayante = (a: Pick<CentreActionDto, "cout" | "devisRequis">): boolean => a.cout !== "GRATUIT" || a.devisRequis;

export interface TotalDevis {
  /** Somme des coûts connus des sites disponibles, en dollars (information : le plafond est par site). */
  totalUsd: number;
  /** Plus gros devis d'un seul site disponible, en dollars (0 si aucun n'est estimé) : base du plafond par site. */
  maxParSiteUsd: number;
  /** Sites disponibles dont le coût est estimé. */
  estimes: number;
  /** Sites disponibles sans estimation (coût `null`). */
  nonEstimes: number;
  /** Sites qui ne peuvent pas partir. */
  indisponibles: number;
  /** Au moins un devis exige un plafond. */
  plafondRequis: boolean;
  /** Identifiants des sites à lancer (disponibles). */
  siteIdsLancables: string[];
}

/** Agrège les devis des sites : total, plus gros devis par site, sites non estimables, sites exclus. */
export function agregerDevis(devis: readonly CentreDevis[]): TotalDevis {
  let totalUsd = 0;
  let maxParSiteUsd = 0;
  let estimes = 0;
  let nonEstimes = 0;
  let indisponibles = 0;
  let plafondRequis = false;
  const siteIdsLancables: string[] = [];
  for (const d of devis) {
    if (!d.disponible) {
      indisponibles += 1;
      continue;
    }
    siteIdsLancables.push(d.siteId);
    if (d.requis) plafondRequis = true;
    if (d.coutUsd === null || !Number.isFinite(d.coutUsd)) nonEstimes += 1;
    else {
      estimes += 1;
      totalUsd += d.coutUsd;
      if (d.coutUsd > maxParSiteUsd) maxParSiteUsd = d.coutUsd;
    }
  }
  return { totalUsd: arrondiCents(totalUsd), maxParSiteUsd: arrondiCents(maxParSiteUsd), estimes, nonEstimes, indisponibles, plafondRequis, siteIdsLancables };
}

const arrondiCents = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Plafond par site proposé : le plus gros devis par site arrondi au cent supérieur (au moins 0,01 $ s'il est positif) ; 0 → 0. */
export function plafondSuggere(maxParSiteUsd: number): number {
  if (!(maxParSiteUsd > 0)) return 0;
  return Math.max(0.01, Math.ceil(Math.round(maxParSiteUsd * 100 * 1e6) / 1e6) / 100);
}

/** Montant en dollars pour l'écran : « 0,05 $ », « < 0,01 $ » pour un montant positif minuscule. */
export function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "non estimé";
  if (n > 0 && n < 0.01) return "< 0,01 $";
  return `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

/** Lit un plafond saisi (virgule ou point) ; null si vide ou invalide ; refuse le négatif. */
export function lirePlafond(saisie: string): number | null {
  const t = saisie.trim().replace(",", ".").replace(/\s/g, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Dépense maximale possible : plafond par site × nombre de sites lancés (information). */
export const depenseMaximale = (plafondParSiteUsd: number, nbSites: number): number => arrondiCents(plafondParSiteUsd * nbSites);

export type ValidationPlafond = { ok: true; maxCostUsd: number | undefined } | { ok: false; raison: string };

/**
 * Le plafond saisi est-il acceptable ? Le plafond (`maxCostUsd`) s'applique À CHAQUE SITE : le serveur compare le devis de
 * chaque site au plafond. Requis si un devis l'exige ; jamais inférieur au plus gros devis par site.
 */
export function validerPlafond(total: TotalDevis, saisie: string): ValidationPlafond {
  const plafond = lirePlafond(saisie);
  if (saisie.trim() !== "" && plafond === null) return { ok: false, raison: "Saisissez un montant valide en dollars." };
  if (total.siteIdsLancables.length === 0) return { ok: false, raison: "Aucun site ne peut être lancé." };
  if (plafond === null) {
    return total.plafondRequis ? { ok: false, raison: "Indiquez le plafond que vous acceptez de dépenser par site." } : { ok: true, maxCostUsd: undefined };
  }
  if (total.estimes > 0 && plafond < total.maxParSiteUsd) return { ok: false, raison: `Le plafond par site est inférieur au plus gros devis (${formatUsd(total.maxParSiteUsd)}).` };
  return { ok: true, maxCostUsd: plafond };
}

// ── Résultats de lancement ───────────────────────────────────

export type CategorieResultat = "ok" | CentreCodeErreur;

export const categorieResultat = (r: Pick<CentreLancementResultat, "ok" | "code">): CategorieResultat => (r.ok ? "ok" : r.code ?? "ERREUR");

const LIBELLES_RESULTAT: Record<CategorieResultat, string> = {
  ok: "Lancé",
  DEVIS_REQUIS: "Devis requis avant de lancer",
  PLAFOND: "Plafond dépassé : le devis est supérieur au plafond fixé",
  DEJA_EN_COURS: "Déjà en cours : rien n'a été relancé",
  INDISPONIBLE: "Indisponible pour ce site",
  ERREUR: "Erreur : l'action n'a pas démarré",
};

/** Phrase française pour un résultat, avec le message du serveur s'il y en a un. */
export function libelleResultat(r: CentreLancementResultat): string {
  const base = LIBELLES_RESULTAT[categorieResultat(r)];
  const message = r.message ? (r.ok ? texteSansReglage(r.message) : messageLisible(r.message)) : null;
  if (r.ok) return message ? `${base} : ${message}` : r.statut === "OK" ? "Terminé" : base;
  const devis = r.devis && r.devis.coutUsd !== null ? ` (devis ${formatUsd(r.devis.coutUsd)})` : "";
  return `${base}${devis}${message ? ` — ${message}` : ""}`;
}

export interface BilanLancement {
  total: number;
  lances: number;
  refuses: number;
  parCode: Partial<Record<CentreCodeErreur, number>>;
}

export function bilanLancement(resultats: readonly CentreLancementResultat[]): BilanLancement {
  const parCode: Partial<Record<CentreCodeErreur, number>> = {};
  let lances = 0;
  for (const r of resultats) {
    if (r.ok) lances += 1;
    else {
      const code = r.code ?? "ERREUR";
      parCode[code] = (parCode[code] ?? 0) + 1;
    }
  }
  return { total: resultats.length, lances, refuses: resultats.length - lances, parCode };
}

/** Phrase de synthèse pour un toast : « 3 sites lancés sur 4 (1 déjà en cours). » */
export function resumeLancement(resultats: readonly CentreLancementResultat[], libelleAction: string): string {
  const b = bilanLancement(resultats);
  if (b.total === 0) return "Aucun site à lancer.";
  const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;
  if (b.refuses === 0) return b.total === 1 ? `« ${libelleAction} » lancée.` : `« ${libelleAction} » lancée sur ${pluriel(b.lances, "site", "sites")}.`;
  const detail = Object.entries(b.parCode)
    .map(([code, n]) => `${n} ${LIBELLES_COURTS[code as CentreCodeErreur]}`)
    .join(", ");
  if (b.lances === 0) return `« ${libelleAction} » n'a démarré sur aucun site (${detail}).`;
  return `« ${libelleAction} » lancée sur ${b.lances} site${b.lances > 1 ? "s" : ""} sur ${b.total} (${detail}).`;
}

const LIBELLES_COURTS: Record<CentreCodeErreur, string> = {
  DEVIS_REQUIS: "sans devis",
  PLAFOND: "au-dessus du plafond",
  DEJA_EN_COURS: "déjà en cours",
  INDISPONIBLE: "indisponible(s)",
  ERREUR: "en erreur",
};

// ── Compteurs et filtres ─────────────────────────────────────

const categorieStatut = (s: CentreStatut): CleCompteur | null =>
  estEnTravail(s) ? "enCours" : s === "ECHEC" ? "echecs" : s === "JAMAIS" ? "jamais" : s === "INDISPONIBLE" ? "indisponibles" : null;

/** Compteurs sur les cellules (site × action) des sites donnés. */
export function compterCellules(sites: readonly SiteLigne[], actions: readonly CentreActionDto[], index: EtatIndex): Compteurs {
  const c: Compteurs = { enCours: 0, echecs: 0, jamais: 0, indisponibles: 0 };
  for (const s of sites) {
    for (const a of actions) {
      const cle = categorieStatut(etatCellule(index, s.id, a.id).statut);
      if (cle) c[cle] += 1;
    }
  }
  return c;
}

/** Vrai si au moins une cellule est en file ou en cours : sondage rapproché. */
export function aTravailEnCours(etats: readonly CentreActionEtat[]): boolean {
  return etats.some((e) => estEnTravail(e.statut));
}

const normalise = (t: string): string => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** Un site a-t-il un problème ? Oui s'il a au moins une cellule en ECHEC (INDISPONIBLE n'en est pas un). */
export function siteAUnProbleme(site: SiteLigne, actions: readonly CentreActionDto[], index: EtatIndex): boolean {
  return actions.some((a) => etatCellule(index, site.id, a.id).statut === "ECHEC");
}

/** Chiffre du haut actif comme filtre, `null` si aucun. */
export const filtreCompteurActif = (f: FiltresPilotage): CleCompteur | null => (f.problemesSeulement ? "echecs" : f.statut ?? null);

/** Clic sur un chiffre : pose son filtre (un seul à la fois), ou le retire s'il est déjà actif. */
export function basculerFiltreCompteur(f: FiltresPilotage, cle: CleCompteur): FiltresPilotage {
  const actif = filtreCompteurActif(f) === cle;
  return { texte: f.texte, problemesSeulement: !actif && cle === "echecs", statut: actif || cle === "echecs" ? null : cle };
}

/** Phrase qui annonce le filtre actif. */
export const LIBELLES_FILTRE_COMPTEUR: Record<CleCompteur, string> = {
  enCours: "sites avec au moins une action en cours",
  echecs: "sites avec au moins un échec",
  jamais: "sites avec au moins une action jamais lancée",
  indisponibles: "sites avec au moins une action indisponible",
};

/** Filtre texte (nom, domaine, dossier, sans accents) et filtre d'un chiffre du haut (au moins une cellule concernée). */
export function filtrerSites(sites: readonly SiteLigne[], filtres: FiltresPilotage, actions: readonly CentreActionDto[], index: EtatIndex): SiteLigne[] {
  const q = normalise(filtres.texte);
  return sites.filter((s) => {
    if (q && !normalise(`${s.name} ${s.domain} ${s.dossier ?? ""}`).includes(q)) return false;
    if (filtres.problemesSeulement && !siteAUnProbleme(s, actions, index)) return false;
    const statut = filtres.statut;
    if (statut && !actions.some((a) => categorieStatut(etatCellule(index, s.id, a.id).statut) === statut)) return false;
    return true;
  });
}

export const filtresActifs = (f: FiltresPilotage): boolean => f.texte.trim() !== "" || filtreCompteurActif(f) !== null;

// ── Lancements ───────────────────────────────────────────────

export interface PlanLancement {
  /** Sites à envoyer, par déclencheur (au plus deux appels : RELANCE pour les échecs, MANUEL pour le reste). */
  appels: { declencheur: CentreDeclencheurClient; siteIds: string[] }[];
  /** Sites écartés avant l'appel : déjà en file / en cours, ou indisponibles. */
  ignores: { siteId: string; raison: "EN_COURS" | "INDISPONIBLE" }[];
}

/** Prépare un lancement multi-sites : écarte les cellules déjà en travail ou indisponibles, sépare relances et lancements. */
export function planifierLancement(actionId: CentreActionId, siteIds: readonly string[], index: EtatIndex): PlanLancement {
  const manuel: string[] = [];
  const relance: string[] = [];
  const ignores: PlanLancement["ignores"] = [];
  for (const siteId of siteIds) {
    const statut = etatCellule(index, siteId, actionId).statut;
    if (statut === "INDISPONIBLE") ignores.push({ siteId, raison: "INDISPONIBLE" });
    else if (estEnTravail(statut)) ignores.push({ siteId, raison: "EN_COURS" });
    else (statut === "ECHEC" ? relance : manuel).push(siteId);
  }
  const appels: PlanLancement["appels"] = [];
  if (relance.length > 0) appels.push({ declencheur: "RELANCE", siteIds: relance });
  if (manuel.length > 0) appels.push({ declencheur: "MANUEL", siteIds: manuel });
  return { appels, ignores };
}

// ── Sites ────────────────────────────────────────────────────

/** Construit les lignes de la grille à partir de la liste des sites et des dossiers ; les sites archivés sont omis. */
export function construireLignes(
  sites: readonly { id: string; name: string; domain: string; folderId: string | null; archived: boolean }[],
  dossiers: readonly { id: string; name: string }[],
): SiteLigne[] {
  const nomDossier = new Map(dossiers.map((d) => [d.id, d.name]));
  return sites
    .filter((s) => !s.archived)
    .map((s) => ({ id: s.id, name: s.name, domain: s.domain, dossier: s.folderId ? nomDossier.get(s.folderId) ?? null : null }));
}

/** Repli quand la liste des sites est indisponible : une ligne par identifiant vu dans les états, triée. */
export function lignesDepuisEtats(etats: readonly CentreActionEtat[]): SiteLigne[] {
  const ids = [...new Set(etats.map((e) => e.siteId))].sort((a, b) => a.localeCompare(b, "fr"));
  return ids.map((id) => ({ id, name: id, domain: "", dossier: null }));
}

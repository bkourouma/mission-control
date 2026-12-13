/**
 * Formats d'affichage de la discussion avec le superviseur : montants en dollars, coût d'une réponse, dates relatives,
 * compteur de saisie, titre et nom de site. Fonctions pures : aucun React, aucune lecture d'environnement.
 * La date courante est un paramètre (`now`) pour des tests stables. Les dates sont lues dans le fuseau local du navigateur.
 * Espace insécable (U+00A0) entre un nombre et son unité (« 0,42 $ », « 5 min », « 12 déc. »).
 */
import { DEFAULT_CHAT_TITLE } from "@/lib/seo/chat/types";
import { DASH } from "@/components/seo/ui/format";

const NBSP = " ";
const MS_MINUTE = 60_000;
const MS_HOUR = 3_600_000;
const MS_JOUR = 86_400_000;

const MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."] as const;
const MOIS_LONGS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
] as const;

/** Seuils du compteur de saisie (en pour cent du maximum). */
const SEUIL_AFFICHAGE = 80;
const SEUIL_ATTENTION = 90;

function nombreFr(n: number, decimales: 0 | 2): string {
  return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(n);
}

/** Montant en dollars : entier → « 10 $ », sinon deux décimales → « 7,50 $ ». Valeur non finie → « — ». */
export function formatMontantUsd(n: number): string {
  if (!Number.isFinite(n)) return DASH;
  return `${nombreFr(n, Number.isInteger(n) ? 0 : 2)}${NBSP}$`;
}

/**
 * Coût d'une réponse ou d'une estimation : null ou non fini → « — » ; 0 → « 0 $ » ; strictement entre 0 et 0,01 →
 * « moins de 0,01 $ » ; sinon deux décimales (« 0,42 $ », « 12,30 $ »).
 */
export function formatCoutChat(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH;
  if (n === 0) return `0${NBSP}$`;
  if (n > 0 && n < 0.01) return `moins de 0,01${NBSP}$`;
  return `${nombreFr(n, 2)}${NBSP}$`;
}

function lireDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t);
}

/** Écart en jours calendaires locaux entre `a` et `b` (b − a), sans effet des changements d'heure. */
function joursCalendaires(a: Date, b: Date): number {
  const ja = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const jb = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((jb - ja) / MS_JOUR);
}

/** « 12 déc. » ; avec l'année si ce n'est pas l'année de `now` (« 12 déc. 2025 »). */
function dateCourte(d: Date, now: Date): string {
  const jour = `${d.getDate()}${NBSP}${MOIS_COURTS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? jour : `${jour} ${d.getFullYear()}`;
}

/**
 * Date relative par rapport à `now` : « à l'instant », « il y a 5 min », « il y a 2 h », « hier », « il y a 3 j »,
 * au-delà d'une semaine une date courte. Une date future de plus d'une minute s'affiche en date courte.
 * Chaîne vide si la date est absente ou invalide.
 */
export function dateRelative(iso: string | null | undefined, now: Date): string {
  const d = lireDate(iso);
  if (!d) return "";
  const ecart = now.getTime() - d.getTime();
  if (ecart < 0) return -ecart < MS_MINUTE ? "à l'instant" : dateCourte(d, now);
  if (ecart < MS_MINUTE) return "à l'instant";
  if (ecart < MS_HOUR) return `il y a ${Math.floor(ecart / MS_MINUTE)}${NBSP}min`;
  if (ecart < MS_JOUR) return `il y a ${Math.floor(ecart / MS_HOUR)}${NBSP}h`;
  const jours = joursCalendaires(d, now);
  if (jours <= 1) return "hier";
  if (jours < 7) return `il y a ${jours}${NBSP}j`;
  return dateCourte(d, now);
}

const deuxChiffres = (n: number): string => String(n).padStart(2, "0");

/** « 14 h 05 » (heure locale). */
function heureLongue(d: Date): string {
  return `${d.getHours()}${NBSP}h${NBSP}${deuxChiffres(d.getMinutes())}`;
}

/** Date complète pour une infobulle : « 12 décembre 2026 à 14 h 05 ». Chaîne vide si la date est invalide. */
export function dateComplete(iso: string | null | undefined): string {
  const d = lireDate(iso);
  if (!d) return "";
  return `${d.getDate()} ${MOIS_LONGS[d.getMonth()]} ${d.getFullYear()} à ${heureLongue(d)}`;
}

/** Heure courte locale : « 14:05 ». Chaîne vide si la date est invalide. */
export function heureCourte(iso: string | null | undefined): string {
  const d = lireDate(iso);
  if (!d) return "";
  return `${deuxChiffres(d.getHours())}:${deuxChiffres(d.getMinutes())}`;
}

/** Titre affiché : « Nouvelle discussion » si vide, sinon le titre avec les espaces multiples réduits. */
export function titreAffiche(titre: string | null | undefined): string {
  const nettoye = (titre ?? "").replace(/\s+/g, " ").trim();
  return nettoye === "" ? DEFAULT_CHAT_TITLE : nettoye;
}

export type TonCompteur = "normal" | "attention" | "erreur";

export interface CompteurSaisie {
  /** Vrai à partir de 80 % du maximum. */
  afficher: boolean;
  /** Caractères restants : négatif lorsque le texte dépasse le maximum. */
  restant: number;
  depasse: boolean;
  ton: TonCompteur;
}

/**
 * Compteur d'une zone de saisie : affiché à partir de 80 % de `max`, ton « attention » à partir de 90 %, « erreur » au-delà de `max`.
 * Comparaisons en entiers (longueur × 10 contre max × 8 ou × 9) pour éviter les approximations des décimales.
 */
export function compteurSaisie(longueur: number, max: number): CompteurSaisie {
  const l = Number.isFinite(longueur) ? longueur : 0;
  const depasse = l > max;
  const afficher = max > 0 && l * 100 >= max * SEUIL_AFFICHAGE;
  const ton: TonCompteur = depasse ? "erreur" : max > 0 && l * 100 >= max * SEUIL_ATTENTION ? "attention" : "normal";
  return { afficher, restant: max - l, depasse, ton };
}

/** Nom du site, sinon son identifiant s'il n'est pas (ou plus) dans la liste ; « Tous les sites » si aucun site n'est choisi. */
export function libelleSite(siteId: string | null | undefined, sites: readonly { id: string; name: string }[] | undefined): string {
  const id = siteId?.trim() ?? "";
  if (id === "") return "Tous les sites";
  const site = sites?.find((s) => s.id === id);
  return site && site.name.trim() !== "" ? site.name.trim() : id;
}

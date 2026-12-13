/**
 * Utilitaires COMMUNS aux outils de lecture du chat (lot 2). Fonctions pures ou lectures seules : rien ici n'écrit en base,
 * n'appelle le réseau ni ne lit l'environnement à l'import.
 *
 * Conventions des outils de lecture (à respecter dans chaque fichier du dossier) :
 * - schéma : racine `z.object`, TOUS les champs présents, `.nullable()` pour un champ facultatif (jamais `.optional()` ni
 *   `.default()`) ; la valeur par défaut est appliquée dans `executer` ET écrite dans `.describe()` / la description de l'outil ;
 * - site : champ `siteId` (chaîne ou `null`) ; `null` = le site de la conversation, ou tous les sites quand l'outil le permet ;
 * - résultats compacts : chiffres, dates ISO (`iso`), identifiants utiles pour enchaîner, listes BORNÉES par `listeBornee`
 *   (total réel + comment filtrer), textes tiers courts (`extrait`). Visez moins de 12 000 caractères ;
 * - NE JAMAIS nommer un champ de résultat `key`, `tokens`, `token`, `session`, `sessionId`, `secret`, `password`, `cookie`, `auth`
 *   (le masquage par nom de clé les remplacerait par « [masqué] ») : écrivez `motCle`, `jetonsEntree`, `identifiantSession`…
 * - aucune écriture, aucun appel réseau, aucune collecte déclenchée ; une erreur métier est un `echec(code, message)`.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import { echec, type ContexteOutil, type ResultatEchec } from "../contrat";

// ── Entrées communes ──────────────────────────────────────────

/** `siteId` facultatif d'un outil : `null` = le site de la conversation (ou tous les sites pour un outil qui l'accepte). */
export const schemaSiteIdFacultatif = z
  .string()
  .min(1)
  .max(64)
  .nullable()
  .describe("Identifiant du site (voir lister_sites pour retrouver l'id d'un site par son nom ou son domaine) ; null = site de la conversation, ou tous les sites quand l'outil le permet.");

/** `siteId` obligatoire d'un outil (chaîne non vide ; le site de la conversation est utilisé si la conversation est rattachée à un site). */
export const schemaSiteId = z
  .string()
  .min(1)
  .max(64)
  .describe("Identifiant du site (voir lister_sites pour retrouver l'id d'un site par son nom ou son domaine).");

/** Limite d'une liste : entier de 1 à `max`, `null` = `defaut`. */
export function schemaLimite(max: number, defaut: number) {
  return z.number().int().min(1).max(max).nullable().describe(`Nombre maximal d'éléments renvoyés (1 à ${max}) ; null = ${defaut}.`);
}

/** Nombre de jours d'une période : entier de 1 à `max`, `null` = `defaut`. */
export function schemaJours(max: number, defaut: number) {
  return z.number().int().min(1).max(max).nullable().describe(`Nombre de jours de la période, jusqu'à aujourd'hui (1 à ${max}) ; null = ${defaut}.`);
}

/** Valeur effective d'une limite (ou d'un nombre de jours) : borne et défaut appliqués. */
export function valeurBornee(valeur: number | null | undefined, defaut: number, max: number, min = 1): number {
  const v = typeof valeur === "number" && Number.isFinite(valeur) ? Math.trunc(valeur) : defaut;
  return Math.min(max, Math.max(min, v));
}

// ── Dates et nombres ──────────────────────────────────────────

/** Date ISO complète (2026-12-12T10:00:00.000Z), ou `null`. */
export function iso(date: Date | string | null | undefined): string | null {
  if (date === null || date === undefined) return null;
  const d = typeof date === "string" ? new Date(date) : date;
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Jour AAAA-MM-JJ (UTC) d'une date. Les jours Search Console / GA4 sont déjà des textes de ce format. */
export function jourIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Période de `jours` jours qui se termine à `maintenant` (incluse) : bornes en dates et en jours AAAA-MM-JJ. */
export function periodeJours(maintenant: Date, jours: number): { du: Date; au: Date; duJour: string; auJour: string; jours: number } {
  const au = maintenant;
  const du = new Date(au.getTime() - (jours - 1) * 86_400_000);
  return { du, au, duJour: jourIso(du), auJour: jourIso(au), jours };
}

/** Arrondi à `decimales` décimales ; `null` si la valeur n'est pas un nombre fini. */
export function arrondi(valeur: number | null | undefined, decimales = 2): number | null {
  if (typeof valeur !== "number" || !Number.isFinite(valeur)) return null;
  const f = 10 ** decimales;
  return Math.round(valeur * f) / f;
}

/** Variation en pour cent entre deux valeurs (`null` si la base est nulle ou invalide), arrondie à 1 décimale. */
export function variationPct(actuel: number | null | undefined, precedent: number | null | undefined): number | null {
  if (typeof actuel !== "number" || typeof precedent !== "number" || !Number.isFinite(actuel) || !Number.isFinite(precedent) || precedent === 0) return null;
  return arrondi(((actuel - precedent) / Math.abs(precedent)) * 100, 1);
}

// ── Textes ────────────────────────────────────────────────────

/** Extrait court d'un texte (blancs réduits, coupé avec « … » au-delà de `max`). Pour du texte TIERS : titre de page, requête, commit… */
export function extrait(texte: string | null | undefined, max = 200): string | null {
  if (typeof texte !== "string") return null;
  const propre = texte.replace(/\s+/g, " ").trim();
  if (propre === "") return null;
  return propre.length > max ? `${propre.slice(0, max - 1)}…` : propre;
}

/** JSON stocké en texte : valeur lue, ou `null` si absent ou illisible. */
export function lireJson(texte: string | null | undefined): unknown {
  if (typeof texte !== "string" || texte === "") return null;
  try {
    return JSON.parse(texte) as unknown;
  } catch {
    return null;
  }
}

// ── Listes bornées ────────────────────────────────────────────

export interface ListeBornee<T> {
  /** Nombre total d'éléments qui correspondent aux filtres (pas seulement ceux affichés). */
  total: number;
  /** Nombre d'éléments renvoyés ici. */
  affiches: number;
  /** Vrai s'il en reste : affinez les filtres (site, statut, période) ou augmentez `limite`. */
  tronque: boolean;
  elements: T[];
}

/** Liste bornée : `total` est le compte réel (une requête `count`), `elements` ce qui a été lu (déjà limité par la requête). */
export function listeBornee<T>(elements: T[], total: number): ListeBornee<T> {
  const t = Math.max(total, elements.length);
  return { total: t, affiches: elements.length, tronque: t > elements.length, elements };
}

// ── Sites ─────────────────────────────────────────────────────

/** Identité courte d'un site, telle que renvoyée par les outils. */
export interface SiteCourt {
  id: string;
  nom: string;
  domaine: string;
}

export type ResolutionSite = { ok: true; site: SiteCourt & { archive: boolean } } | { ok: false; echec: ResultatEchec };

/**
 * Résout le site visé : l'id de l'entrée, sinon le site de la conversation. Échec `ENTREES_INVALIDES` si aucun des deux,
 * `INTROUVABLE` si le site n'existe pas. (Le contrôle « autre site que celui de la conversation » est fait par le contrat.)
 */
export async function resoudreSite(contexte: Pick<ContexteOutil, "prisma" | "siteId">, siteId: string | null): Promise<ResolutionSite> {
  const id = siteId ?? contexte.siteId;
  if (!id) return { ok: false, echec: echec("ENTREES_INVALIDES", "Indiquez le site visé (siteId) : utilisez lister_sites pour retrouver son identifiant.") };
  const site = await contexte.prisma.site.findUnique({ where: { id }, select: { id: true, name: true, domain: true, archivedAt: true } });
  if (!site) return { ok: false, echec: echec("INTROUVABLE", "Aucun site ne porte cet identifiant : utilisez lister_sites pour retrouver le bon.") };
  return { ok: true, site: { id: site.id, nom: site.name, domaine: site.domain, archive: site.archivedAt !== null } };
}

/**
 * Site auquel restreindre une lecture multi-sites : l'id demandé, sinon le site de la conversation, sinon `null` (tous les sites).
 * Ne vérifie pas l'existence (une liste vide suffit à répondre).
 */
export function siteDePortee(contexte: Pick<ContexteOutil, "siteId">, siteId: string | null): string | null {
  return siteId ?? contexte.siteId;
}

/** Table id -> identité courte de tous les sites visibles (le site de la conversation seul si elle est rattachée à un site). */
export async function indexSites(contexte: Pick<ContexteOutil, "prisma" | "siteId">): Promise<Map<string, SiteCourt>> {
  const sites = await contexte.prisma.site.findMany({
    where: contexte.siteId ? { id: contexte.siteId } : undefined,
    select: { id: true, name: true, domain: true },
    orderBy: { name: "asc" },
    take: 200,
  });
  return new Map(sites.map((s) => [s.id, { id: s.id, nom: s.name, domaine: s.domain }]));
}

/** `{ siteId }` si le site de portée est connu, sinon filtre vide (à étaler dans un `where`). */
export function filtreSite(siteId: string | null): { siteId?: string } {
  return siteId ? { siteId } : {};
}

// ── Période Search Console (identique à l'écran) ──────────────

/** Fuseau de référence de Search Console (jour des données Google). */
export const FUSEAU_GSC = "America/Los_Angeles";

export interface PeriodeGsc {
  /** Période courante retenue (jours AAAA-MM-JJ, bornes incluses). */
  courante: { from: string; to: string };
  /** Période précédente de même durée, ou `null` (collecte arrêtée : l'écran ne compare pas). */
  precedente: { from: string; to: string } | null;
  jours: number;
  /** Fin théorique avant ajustement (aujourd'hui au fuseau du Pacifique moins le retard Search Console). */
  finTheorique: string;
  premierJour: string | null;
  dernierJour: string | null;
  /** Vrai : la période a été décalée pour finir au dernier jour importé (retard normal de Google). */
  decalee: boolean;
  /** Vrai : collecte arrêtée (dernier jour importé plus ancien que le retard normal) ; période non décalée, sans comparaison. */
  arretee: boolean;
  /** Phrase explicative (retard ou collecte arrêtée), ou `null`. */
  note: string | null;
}

/**
 * UNE seule règle de période Search Console pour tous les outils, identique à l'écran du site (`src/app/seo/[siteId]/page.tsx` :
 * `todayIso(now, "America/Los_Angeles")`, retard `GSC_LAG_DAYS`, `resolveMixedSourcePeriod` / `shiftWindowsToDataEnd`) : fin = aujourd'hui
 * (Pacifique) - 2 jours, période de `jours` jours, précédente de même durée juste avant, ramenée au dernier jour réellement importé.
 * Collecte arrêtée (plus de 3 jours de retard) : fenêtre non décalée et pas de comparaison, comme l'écran. Lecture seule de `GscDay`.
 */
export async function periodeGsc(prisma: Pick<PrismaClient, "gscDay">, siteId: string, maintenant: Date, jours: number): Promise<PeriodeGsc> {
  const bornes = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _max: { date: true }, _min: { date: true } });
  const dernierJour = bornes._max.date ?? null;
  const premierJour = bornes._min.date ?? null;
  const finTheorique = shiftDays(todayIso(maintenant, FUSEAU_GSC), -GSC_LAG_DAYS);
  const courante = { from: shiftDays(finTheorique, -(jours - 1)), to: finTheorique };
  const precedente = { from: shiftDays(courante.from, -jours), to: shiftDays(courante.from, -1) };
  const fenetres = shiftWindowsToDataEnd(courante, precedente, dernierJour);
  const arretee = fenetres.stale;
  const note = arretee
    ? `Collecte Search Console apparemment arrêtée : dernier jour importé ${dernierJour}. La période n'est pas ramenée à ce jour (les jours suivants sont sans donnée) et n'est pas comparée.`
    : fenetres.dataEnd.capped
      ? `Période ramenée au dernier jour importé (${dernierJour}) : Search Console livre ses chiffres avec 2 à 3 jours de retard.`
      : null;
  return {
    courante: fenetres.current,
    precedente: arretee ? null : fenetres.previous,
    jours,
    finTheorique,
    premierJour,
    dernierJour,
    decalee: fenetres.dataEnd.capped,
    arretee,
    note,
  };
}

// ── Étapes des recommandations (identiques à l'écran) ─────────

export type EtapeRecommandationId = "decide" | "running" | "ready" | "done" | "closed";

export interface EtapeRecommandation {
  id: EtapeRecommandationId;
  libelle: string;
  statuts: readonly string[];
}

/**
 * Les cinq étapes de la boîte du superviseur, telles que l'utilisateur les voit (`STAGES` de `src/components/seo/superviseur/logic.ts` ;
 * un test vérifie l'égalité). Chaque statut appartient à UNE étape. Les outils parlent avec ces étapes, jamais avec leur propre définition.
 */
export const ETAPES_RECOMMANDATION: readonly EtapeRecommandation[] = [
  { id: "decide", libelle: "À décider", statuts: ["PROPOSED"] },
  { id: "running", libelle: "En cours", statuts: ["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED", "VERIFYING"] },
  { id: "ready", libelle: "Prêt à fusionner", statuts: ["READY_TO_MERGE"] },
  { id: "done", libelle: "Terminé", statuts: ["MERGED", "DEPLOYING", "DONE"] },
  { id: "closed", libelle: "Rejeté, résolu ou en échec", statuts: ["DISMISSED", "RESOLVED", "FAILED", "ROLLED_BACK"] },
];

/** Étapes dites « ouvertes » : tout ce qui n'est ni terminé ni clos (à décider, en cours, prêt à fusionner). UNE seule définition. */
export const ETAPES_OUVERTES: readonly EtapeRecommandationId[] = ["decide", "running", "ready"];

/** Statuts des étapes ouvertes. */
export const STATUTS_OUVERTS: readonly string[] = ETAPES_RECOMMANDATION.filter((e) => ETAPES_OUVERTES.includes(e.id)).flatMap((e) => e.statuts);

/** Étape d'un statut (`null` si le statut est inconnu). */
export function etapeDe(statut: string): EtapeRecommandationId | null {
  return ETAPES_RECOMMANDATION.find((e) => e.statuts.includes(statut))?.id ?? null;
}

/** Décompte par étape de l'écran à partir des compteurs par statut, + total des étapes ouvertes. Les statuts inconnus sont ignorés. */
export function comptesParEtape(parStatut: Readonly<Record<string, number>>): {
  parEtape: Record<EtapeRecommandationId, { libelle: string; nombre: number }>;
  ouvertes: number;
} {
  const parEtape = Object.fromEntries(ETAPES_RECOMMANDATION.map((e) => [e.id, { libelle: e.libelle, nombre: e.statuts.reduce((n, s) => n + (parStatut[s] ?? 0), 0) }])) as Record<
    EtapeRecommandationId,
    { libelle: string; nombre: number }
  >;
  const ouvertes = ETAPES_OUVERTES.reduce((n, id) => n + parEtape[id].nombre, 0);
  return { parEtape, ouvertes };
}

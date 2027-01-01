import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import type { PrismaClient } from "@/generated/prisma/client";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { RANK_DEVICES, weekStartOf, type RankDevice } from "@/lib/seo/rank-types";
import { domainAliasesFor } from "@/lib/seo/superviseur/blog/site-profiles";
import { blocsDepuisFeatures, lirePageSerp, resultatsDepuisRankResults } from "./analyse";
import { comparerTop10, trouverRelevePrecedent, type ComparaisonTop10 } from "./comparaison";
import { estModeTop10, MODE_TOP10_DEFAUT, type ModeTop10, type ReleveTop10 } from "./types";

/**
 * Lecture SEULE de l'historique du top 10 Google d'un mot-clé suivi : aucune écriture, aucun appel DataForSEO.
 * Sources : les lignes `SerpCheck` (détail complet depuis cette collecte) et, en repli, `SeoRankCheck` (relevés d'avant, « réduits »).
 */

export const SEMAINES_DEFAUT = 8;
export const SEMAINES_MIN = 1;
export const SEMAINES_MAX = 26;
/** Nombre maximal de relevés renvoyés (les plus récents). */
export const MAX_RELEVES_TOP10 = 60;
const JOUR_MS = 86_400_000;

export interface LectureTop10 {
  motCle: { id: string; requete: string; codeLieu: number | null; libelleLieu: string | null };
  /** Domaine du site, minuscules, sans « www. ». */
  domaineSite: string;
  /** Alias officiels du site (domainAliasesFor), domaineSite inclus. */
  domainesSite: string[];
  /** Domaines des concurrents déclarés du site, normalisés, sans doublon. */
  concurrents: string[];
  reglage: ModeTop10;
  semaines: number;
  /** Du plus récent au plus ancien. */
  releves: ReleveTop10[];
  /** Vrai si au moins un relevé est « réduit » (sans extrait ni blocs complets). */
  donneesPartielles: boolean;
}

export interface OptionsLectureTop10 {
  siteId: string;
  motCleId: string;
  appareil?: RankDevice;
  semaines?: number;
  prisma?: PrismaClient;
  now?: Date;
}

function normaliserSemaines(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return SEMAINES_DEFAUT;
  return Math.min(SEMAINES_MAX, Math.max(SEMAINES_MIN, Math.floor(v)));
}

function appareilValide(v: unknown): RankDevice | null {
  return typeof v === "string" && (RANK_DEVICES as readonly string[]).includes(v) ? (v as RankDevice) : null;
}

function domaineNormalise(d: string): string {
  return d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
}

/**
 * Règles de fusion des deux sources (une semaine = lundi UTC de `checkedAt`) :
 *  1. Chaque ligne SerpCheck devient un relevé. `codeLieu > 0` : « complet » ; `codeLieu` 0 (héritée de Serper : ni extrait ni blocs, appareil
 *     non fiable) : « reduit », et traitée comme appartenant à l'appareil « desktop ».
 *  2. Une ligne SeoRankCheck (source « dataforseo ») devient un relevé « reduit » sauf si une ligne SerpCheck DÉTAILLÉE (codeLieu > 0)
 *     de même appareil et même lieu existe la même semaine.
 *  3. Une ligne SerpCheck héritée (codeLieu 0) est masquée si un relevé SeoRankCheck « desktop » existe la même semaine (tout lieu),
 *     pour ne pas afficher deux fois la même collecte.
 */
export async function lireTop10MotCle(opts: OptionsLectureTop10): Promise<LectureTop10 | null> {
  const prisma = opts.prisma ?? (await import("@/lib/db")).prisma;
  const now = opts.now ?? new Date();
  const semaines = normaliserSemaines(opts.semaines);
  const appareil = opts.appareil === undefined ? null : appareilValide(opts.appareil);
  const depuis = new Date(now.getTime() - semaines * 7 * JOUR_MS);

  const motCle = await prisma.seoKeyword.findFirst({
    where: { id: opts.motCleId, seoSiteId: opts.siteId },
    select: { id: true, query: true, locationCode: true, locationLabel: true, languageCode: true },
  });
  if (!motCle) return null;
  const site = await prisma.site.findUnique({ where: { id: opts.siteId }, select: { id: true, domain: true, country: true, language: true } });
  if (!site) return null;

  const fenetre = { gte: depuis, lte: now };
  const [lignesSerp, lignesRang, concurrentsBruts, reglageBrut] = await Promise.all([
    prisma.serpCheck.findMany({
      where: { keywordId: motCle.id, checkedAt: fenetre, ...(appareil ? { appareil } : {}) },
      orderBy: { checkedAt: "desc" },
      take: MAX_RELEVES_TOP10,
      select: { checkedAt: true, appareil: true, codeLieu: true, ownPosition: true, ownUrl: true, blocs: true, results: true },
    }),
    prisma.seoRankCheck.findMany({
      where: { keywordId: motCle.id, source: "dataforseo", ...READABLE_CHECK, checkedAt: fenetre, ...(appareil ? { device: appareil } : {}) },
      orderBy: { checkedAt: "desc" },
      take: MAX_RELEVES_TOP10,
      select: { checkedAt: true, device: true, locationCode: true, position: true, url: true, features: true, featureHolders: true, results: true, status: true, depthRead: true },
    }),
    prisma.siteCompetitor.findMany({ where: { siteId: opts.siteId }, select: { domain: true }, orderBy: { createdAt: "asc" } }),
    prisma.seoSerpTop10Settings.findUnique({ where: { siteId: opts.siteId }, select: { mode: true } }),
  ]);

  // Index pour les règles 2 et 3.
  const detailleesSerp = new Set<string>();
  for (const l of lignesSerp) {
    if (l.codeLieu > 0) detailleesSerp.add(`${appareilValide(l.appareil) ?? "desktop"}|${l.codeLieu}|${weekStartOf(l.checkedAt)}`);
  }
  const semainesRangDesktop = new Set<string>();
  for (const l of lignesRang) if (l.device === "desktop") semainesRangDesktop.add(weekStartOf(l.checkedAt));

  // Page de résultats tronquée : « absent » ne vaut que jusqu'au rang lu. La note vaut aussi pour le relevé SerpCheck de la même collecte.
  const cleCollecte = (app: string, codeLieu: number, date: Date) => `${app}|${codeLieu}|${weekStartOf(date)}`;
  const notes = new Map<string, string | null>();
  for (const l of lignesRang) {
    const cle = cleCollecte(appareilValide(l.device) ?? "desktop", l.locationCode, l.checkedAt);
    // Lignes du plus récent au plus ancien : seul le dernier relevé lisible de la semaine compte.
    if (!notes.has(cle)) notes.set(cle, noteNonMesure(l));
  }

  const releves: ReleveTop10[] = [];
  for (const l of lignesSerp) {
    const complet = l.codeLieu > 0;
    const app = complet ? (appareilValide(l.appareil) ?? "desktop") : "desktop";
    if (!complet && semainesRangDesktop.has(weekStartOf(l.checkedAt))) continue;
    const page = lirePageSerp(l.results, l.blocs);
    const note = complet && l.ownPosition === null ? notes.get(cleCollecte(app, l.codeLieu, l.checkedAt)) : null;
    releves.push({
      ...(note ? { positionNote: note } : {}),
      date: l.checkedAt.toISOString(),
      appareil: app,
      codeLieu: l.codeLieu,
      positionSite: l.ownPosition,
      urlSite: l.ownUrl,
      detail: complet ? "complet" : "reduit",
      top10: page.top10,
      blocs: page.blocs,
    });
  }
  for (const l of lignesRang) {
    const app = appareilValide(l.device) ?? "desktop";
    if (detailleesSerp.has(`${app}|${l.locationCode}|${weekStartOf(l.checkedAt)}`)) continue;
    const note = noteNonMesure(l);
    releves.push({
      ...(note ? { positionNote: note } : {}),
      date: l.checkedAt.toISOString(),
      appareil: app,
      codeLieu: l.locationCode,
      positionSite: l.position,
      urlSite: l.url,
      detail: "reduit",
      top10: resultatsDepuisRankResults(l.results),
      blocs: blocsDepuisFeatures(l.features, l.featureHolders),
    });
  }
  // Du plus récent au plus ancien ; à date égale, le relevé complet d'abord.
  releves.sort((a, b) => (a.date === b.date ? (a.detail === b.detail ? 0 : a.detail === "complet" ? -1 : 1) : a.date < b.date ? 1 : -1));
  const gardes = releves.slice(0, MAX_RELEVES_TOP10);

  const domaineSite = domaineNormalise(site.domain);
  const domainesSite = [...new Set([domaineSite, ...domainAliasesFor(site.domain).map(domaineNormalise)])].filter(Boolean);
  const concurrents = [...new Set(concurrentsBruts.map((c) => domaineNormalise(c.domain)).filter(Boolean))];
  const lieu = resolveKeywordPlace({ locationCode: motCle.locationCode, languageCode: motCle.languageCode }, { country: site.country, language: site.language });

  return {
    motCle: { id: motCle.id, requete: motCle.query, codeLieu: lieu?.locationCode ?? null, libelleLieu: motCle.locationLabel },
    domaineSite,
    domainesSite,
    concurrents,
    reglage: estModeTop10(reglageBrut?.mode) ? reglageBrut.mode : MODE_TOP10_DEFAUT,
    semaines,
    releves: gardes,
    donneesPartielles: gardes.some((r) => r.detail === "reduit"),
  };
}

/** « non mesuré au-delà du rang N » quand l'absence du site n'est pas établie ; null sinon. */
function noteNonMesure(l: { position: number | null; status: string; depthRead: number | null }): string | null {
  if (l.position !== null || measureCheck(l) !== "unknown") return null;
  return l.depthRead === null ? "non mesuré" : `non mesuré au-delà du rang ${l.depthRead}`;
}

/** Compare `releves[index]` au relevé plus ancien de même appareil et même lieu ; null s'il n'y en a pas. */
export function comparerAvecPrecedent(lecture: LectureTop10, index: number): ComparaisonTop10 | null {
  const courant = lecture.releves[index];
  if (!courant) return null;
  const precedent = trouverRelevePrecedent(lecture.releves, index);
  return precedent ? comparerTop10(precedent, courant) : null;
}

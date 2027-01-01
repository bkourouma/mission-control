import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import type { PrismaClient } from "@/generated/prisma/client";
import { domainePrincipal } from "@/lib/seo/superviseur/blog/site-profiles";

/**
 * Changements de page classée par Google : quand, pour un même mot-clé (même appareil, même lieu), l'URL classée d'un relevé
 * hebdomadaire diffère de celle du relevé précédent. Ce sont des FAITS déduits des relevés (SeoRankCheck.url), enregistrés
 * dans `RankedPageChange` pour que le chat puisse dater un changement. Détection pure, écriture idempotente, jamais bloquante.
 */

export interface ReleveSerie {
  weekStart: string;
  url: string | null;
  position: number | null;
}

export interface ChangementPage {
  date: string;
  pageAvant: string;
  pageApres: string;
  positionAvant: number | null;
  positionApres: number | null;
}

export interface SerieChangements {
  siteId: string | null;
  keywordId: string;
  device: string;
  locationCode: number;
}

export interface BilanSynchronisation {
  crees: number;
  misAJour: number;
  supprimes: number;
}

/** Nombre maximal de relevés lus par série (les plus récents). */
export const RELEVES_MAX_PAR_SERIE = 400;
/** Longueur maximale d'une URL enregistrée. */
export const URL_MAX = 500;
const REPORT_MAX = 200;

/**
 * Forme comparable d'une URL : hôte sans « www. », sans fragment, sans slash final, http = https ; la requête est conservée.
 * L'ancien domaine d'un site supervisé est ramené à son domaine en vigueur : la même page avant et après un changement de domaine
 * reste la même page (sinon chaque mot-clé signalerait un faux changement de page au premier relevé suivant).
 */
export function normaliserUrlPourComparaison(brut: string): string {
  const texte = brut.trim();
  try {
    const u = new URL(texte);
    const nomHote = u.hostname.toLowerCase().replace(/^www\./, "");
    const principal = domainePrincipal(nomHote);
    const host = principal === nomHote ? u.host.toLowerCase().replace(/^www\./, "") : principal;
    const chemin = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    return `${host}${chemin || "/"}${u.search}`;
  } catch {
    return texte;
  }
}

const tronquer = (url: string): string => (url.length > URL_MAX ? url.slice(0, URL_MAX) : url);

/**
 * Changements de page d'UNE série de relevés (un par semaine, dans n'importe quel ordre). Un relevé est comparé au relevé
 * immédiatement précédent : il y a changement seulement si les deux ont une URL et que leurs URL normalisées diffèrent.
 * Passer de « pas d'URL » à une URL (ou l'inverse) n'est jamais un changement.
 */
export function detecterChangementsPage(releves: readonly ReleveSerie[]): ChangementPage[] {
  const parSemaine = new Map<string, ReleveSerie>();
  for (const r of releves) parSemaine.set(r.weekStart, r);
  const tries = [...parSemaine.values()].sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0));
  const out: ChangementPage[] = [];
  for (let i = 1; i < tries.length; i++) {
    const avant = tries[i - 1]!;
    const apres = tries[i]!;
    if (!avant.url || !apres.url) continue;
    if (normaliserUrlPourComparaison(avant.url) === normaliserUrlPourComparaison(apres.url)) continue;
    out.push({
      date: apres.weekStart,
      pageAvant: tronquer(avant.url),
      pageApres: tronquer(apres.url),
      positionAvant: avant.position,
      positionApres: apres.position,
    });
  }
  return out;
}

/** Dates de relevés pour lesquelles un changement est calculable (tous sauf le plus ancien : il n'a pas de précédent). */
function datesEvaluables(releves: readonly ReleveSerie[]): Set<string> {
  const semaines = [...new Set(releves.map((r) => r.weekStart))].sort();
  return new Set(semaines.slice(1));
}

export type ChangementsDb = Pick<PrismaClient, "seoRankCheck" | "rankedPageChange">;

interface PlanSerie {
  attendus: ChangementPage[];
  aCreer: ChangementPage[];
  aMettreAJour: ChangementPage[];
  aSupprimer: Array<{ id: number; date: string; pageAvant: string; pageApres: string }>;
  dejaPresents: number;
}

async function planifierSerie(db: ChangementsDb, serie: SerieChangements): Promise<PlanSerie> {
  const bruts = await db.seoRankCheck.findMany({
    where: { keywordId: serie.keywordId, device: serie.device, locationCode: serie.locationCode, ...READABLE_CHECK },
    select: { weekStart: true, url: true, position: true, status: true, depthRead: true },
    orderBy: { weekStart: "desc" },
    take: RELEVES_MAX_PAR_SERIE,
  });
  const lus = bruts.filter((r) => measureCheck(r) !== "unknown");
  const attendus = detecterChangementsPage(lus);
  const evaluables = datesEvaluables(lus);
  const plusAncienne = lus.length > 0 ? [...lus].map((r) => r.weekStart).sort()[0]! : null;
  const existants = await db.rankedPageChange.findMany({
    where: {
      motCleId: serie.keywordId,
      appareil: serie.device,
      codeLieu: serie.locationCode,
      ...(plusAncienne ? { date: { gte: plusAncienne } } : {}),
    },
    select: { id: true, date: true, pageAvant: true, pageApres: true, positionAvant: true, positionApres: true },
  });
  const parDate = new Map(existants.map((e) => [e.date, e]));
  const datesAttendues = new Set(attendus.map((a) => a.date));
  const plan: PlanSerie = { attendus, aCreer: [], aMettreAJour: [], aSupprimer: [], dejaPresents: 0 };
  for (const a of attendus) {
    const e = parDate.get(a.date);
    if (!e) plan.aCreer.push(a);
    else if (e.pageAvant !== a.pageAvant || e.pageApres !== a.pageApres || e.positionAvant !== a.positionAvant || e.positionApres !== a.positionApres) plan.aMettreAJour.push(a);
    else plan.dejaPresents++;
  }
  for (const e of existants) {
    // Jamais un changement dont le relevé n'est plus lisible (ou dont le précédent est hors de la fenêtre lue).
    if (evaluables.has(e.date) && !datesAttendues.has(e.date)) plan.aSupprimer.push({ id: e.id, date: e.date, pageAvant: e.pageAvant, pageApres: e.pageApres });
  }
  return plan;
}

async function appliquerPlan(db: ChangementsDb, serie: SerieChangements & { siteId: string }, plan: PlanSerie, now?: Date): Promise<BilanSynchronisation> {
  const cle = (date: string) => ({ motCleId_appareil_codeLieu_date: { motCleId: serie.keywordId, appareil: serie.device, codeLieu: serie.locationCode, date } });
  const valeurs = (c: ChangementPage) => ({ pageAvant: c.pageAvant, pageApres: c.pageApres, positionAvant: c.positionAvant, positionApres: c.positionApres });
  for (const c of [...plan.aCreer, ...plan.aMettreAJour]) {
    await db.rankedPageChange.upsert({
      where: cle(c.date),
      create: { siteId: serie.siteId, motCleId: serie.keywordId, appareil: serie.device, codeLieu: serie.locationCode, date: c.date, ...valeurs(c), ...(now ? { detecteLe: now } : {}) },
      update: valeurs(c),
    });
  }
  if (plan.aSupprimer.length > 0) await db.rankedPageChange.deleteMany({ where: { id: { in: plan.aSupprimer.map((s) => s.id) } } });
  return { crees: plan.aCreer.length, misAJour: plan.aMettreAJour.length, supprimes: plan.aSupprimer.length };
}

/**
 * Aligne les changements enregistrés d'une série sur ses relevés. Idempotent. N'écrit rien sans siteId (relevé orphelin).
 * Les changements obsolètes ne sont supprimés que pour des dates dont le relevé existe encore.
 */
export async function synchroniserChangementsSerie(db: ChangementsDb, serie: SerieChangements, now?: Date): Promise<BilanSynchronisation> {
  if (!serie.siteId) return { crees: 0, misAJour: 0, supprimes: 0 };
  const plan = await planifierSerie(db, serie);
  return appliquerPlan(db, { ...serie, siteId: serie.siteId }, plan, now);
}

/** Enveloppe appelée par le relevé : ne lève jamais (le relevé de positions est déjà écrit et payé). */
export async function enregistrerChangementPageMeilleurEffort(db: ChangementsDb, serie: SerieChangements, now?: Date): Promise<BilanSynchronisation | null> {
  try {
    return await synchroniserChangementsSerie(db, serie, now);
  } catch (err) {
    console.error(`[ranked-page-change] changement de page non enregistré (mot-clé ${serie.keywordId}) :`, err instanceof Error ? err.message : "erreur inconnue");
    return null;
  }
}

export interface ChangementRapporte {
  siteId: string;
  keywordId: string;
  device: string;
  locationCode: number;
  date: string;
  pageAvant: string;
  pageApres: string;
}

export interface BilanReconstitution {
  seche: boolean;
  series: number;
  changementsTrouves: number;
  crees: number;
  misAJour: number;
  dejaPresents: number;
  supprimes: number;
  erreurs: string[];
  /** À créer (simulation) ou créés (exécution), bornés. */
  aCreer: ChangementRapporte[];
  aSupprimer: ChangementRapporte[];
}

const LOT_SERIES = 500;

/** Parcourt toutes les séries de relevés rattachées à un site (ou à un seul) et aligne leurs changements. `seche` : rien n'est écrit. */
export async function reconstituerChangementsPage(opts: { db: ChangementsDb; siteId?: string | null; seche: boolean; now?: Date }): Promise<BilanReconstitution> {
  const { db, seche } = opts;
  const bilan: BilanReconstitution = { seche, series: 0, changementsTrouves: 0, crees: 0, misAJour: 0, dejaPresents: 0, supprimes: 0, erreurs: [], aCreer: [], aSupprimer: [] };
  const deja = new Set<string>();
  for (let skip = 0; ; skip += LOT_SERIES) {
    const lot = await db.seoRankCheck.groupBy({
      by: ["keywordId", "device", "locationCode"],
      where: { siteId: opts.siteId ? opts.siteId : { not: null } },
      _max: { siteId: true },
      orderBy: [{ keywordId: "asc" }, { device: "asc" }, { locationCode: "asc" }],
      skip,
      take: LOT_SERIES,
    });
    for (const g of lot) {
      const siteId = g._max.siteId;
      const cleSerie = `${g.keywordId}|${g.device}|${g.locationCode}`;
      if (!siteId || deja.has(cleSerie)) continue;
      deja.add(cleSerie);
      bilan.series++;
      const serie = { siteId, keywordId: g.keywordId, device: g.device, locationCode: g.locationCode };
      try {
        const plan = await planifierSerie(db, serie);
        bilan.changementsTrouves += plan.attendus.length;
        bilan.dejaPresents += plan.dejaPresents;
        const rapporter = (c: { date: string; pageAvant: string; pageApres: string }): ChangementRapporte => ({ ...serie, date: c.date, pageAvant: c.pageAvant, pageApres: c.pageApres });
        for (const c of plan.aCreer) if (bilan.aCreer.length < REPORT_MAX) bilan.aCreer.push(rapporter(c));
        for (const s of plan.aSupprimer) if (bilan.aSupprimer.length < REPORT_MAX) bilan.aSupprimer.push(rapporter(s));
        if (seche) {
          bilan.crees += plan.aCreer.length;
          bilan.misAJour += plan.aMettreAJour.length;
          bilan.supprimes += plan.aSupprimer.length;
        } else {
          const r = await appliquerPlan(db, serie, plan, opts.now);
          bilan.crees += r.crees;
          bilan.misAJour += r.misAJour;
          bilan.supprimes += r.supprimes;
        }
      } catch (err) {
        if (bilan.erreurs.length < REPORT_MAX) bilan.erreurs.push(`${cleSerie} : ${err instanceof Error ? err.message : "erreur inconnue"}`);
      }
    }
    if (lot.length < LOT_SERIES) break;
  }
  return bilan;
}

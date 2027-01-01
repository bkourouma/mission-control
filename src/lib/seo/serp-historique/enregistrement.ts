import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { loadPriorityTag } from "@/lib/seo/rank-daily/service";
import { parseTags } from "@/lib/seo/rank-types";
import { analyserPageSerp, serialiserPageSerp } from "./analyse";
import { MODE_TOP10_DEFAUT, SEUIL_CHUTE_PLACES, estModeTop10, type ModeTop10 } from "./types";

/**
 * Enregistrement du top 10 Google à chaque relevé de position, depuis la réponse DataForSEO DÉJÀ payée (surcoût nul).
 * Appelé par l'ingestion de `rank-collect.ts` (point d'accroche unique : relevés hebdomadaire, quotidien et à la demande) en deux
 * temps, parce que la position précédente doit être lue AVANT l'écriture qui remplace la ligne de la semaine :
 *   1. `preparerTop10` (avant l'écriture de SeoRankCheck) ; 2. `enregistrerTop10MeilleurEffort` (après).
 * Rien ici ne lève : un échec du top 10 ne doit jamais fausser ni bloquer le relevé de position déjà écrit.
 */

const ETIQUETTE_PRIORITAIRE_DEFAUT = "prioritaire";
/** Nombre de relevés précédents examinés pour trouver le dernier qui soit mesuré. */
const RELEVES_PRECEDENTS_MAX = 12;

// ─────────────────────────────────────────────────────────────
// Décision (pure)
// ─────────────────────────────────────────────────────────────

export interface EntreeDecisionTop10 {
  mode: ModeTop10 | string;
  prioritaire: boolean;
  /** Position du relevé précédent de la même série ; null = pas de relevé précédent ou site non classé. */
  positionAvant: number | null;
  /** Position du relevé qui vient d'arriver ; null = sorti du top 100. */
  positionApres: number | null;
}

/** Chute : relevé précédent classé ET (sorti du top 100 OU perte de PLUS de 5 places). Sans relevé précédent : jamais une chute. */
export function estChute(positionAvant: number | null, positionApres: number | null): boolean {
  if (positionAvant === null) return false;
  return positionApres === null || positionApres - positionAvant > SEUIL_CHUTE_PLACES;
}

/** Faut-il enregistrer le top 10 de ce relevé ? Un mode inconnu est traité comme « tous », par prudence. */
export function doitEnregistrerTop10(e: EntreeDecisionTop10): boolean {
  const mode = estModeTop10(e.mode) ? e.mode : MODE_TOP10_DEFAUT;
  if (mode === "desactive") return false;
  if (mode === "tous") return true;
  return e.prioritaire || estChute(e.positionAvant, e.positionApres);
}

// ─────────────────────────────────────────────────────────────
// Temps 1 : préparation (avant l'écriture du relevé de position)
// ─────────────────────────────────────────────────────────────

type DbTop10 = Pick<PrismaClient, "seoSerpTop10Settings" | "seoSiteAlertSettings" | "seoRankCheck" | "serpCheck">;

interface ReglageSite {
  mode: ModeTop10;
  etiquette: string;
}

/** Mode du site et étiquette prioritaire, lus une seule fois par site pendant un appel d'`ingest` (les lectures en cours sont partagées). */
export type CacheTop10 = Map<string, Promise<ReglageSite>>;

export function creerCacheTop10(): CacheTop10 {
  return new Map();
}

export interface ContexteTop10 {
  cache: CacheTop10;
  /** Site du mot-clé ; null = relevé orphelin (rien n'est enregistré). */
  site: { id: string; country: string } | null;
  keywordId: string;
  /** Étiquettes du mot-clé (colonne JSON `SeoKeyword.tags`). */
  tags: string | null | undefined;
  device: string;
  locationCode: number;
}

export interface PlanTop10 {
  siteId: string;
  /** Pays du site en minuscules (« ci »), « » si inconnu. */
  pays: string;
  keywordId: string;
  appareil: string;
  codeLieu: number;
  mode: ModeTop10;
  prioritaire: boolean;
  positionAvant: number | null;
}

async function lireReglageSite(db: DbTop10, siteId: string): Promise<ReglageSite> {
  let mode: ModeTop10 = MODE_TOP10_DEFAUT;
  let etiquette = ETIQUETTE_PRIORITAIRE_DEFAUT;
  try {
    const ligne = await db.seoSerpTop10Settings.findUnique({ where: { siteId }, select: { mode: true } });
    if (ligne && estModeTop10(ligne.mode)) mode = ligne.mode;
  } catch (err) {
    console.error("[serp-top10] réglage du site illisible, repli sur « tous » :", err instanceof Error ? err.message : "erreur inconnue");
  }
  if (mode === "prioritaires_et_chutes") {
    try {
      etiquette = await loadPriorityTag(db as unknown as PrismaClient, siteId);
    } catch (err) {
      console.error("[serp-top10] étiquette prioritaire illisible, repli sur la valeur par défaut :", err instanceof Error ? err.message : "erreur inconnue");
    }
  }
  return { mode, etiquette };
}

/**
 * Prépare l'enregistrement : lit le mode du site (cache), si le mot-clé est prioritaire et, pour le seul mode
 * « prioritaires_et_chutes », la position précédente de la série. Renvoie null quand rien ne sera écrit (orphelin ou désactivé).
 * Ne lève jamais : en cas de lecture impossible, repli prudent (« tous » écrit ; « prioritaires_et_chutes » : critère prioritaire seul).
 */
export async function preparerTop10(db: DbTop10, ctx: ContexteTop10): Promise<PlanTop10 | null> {
  if (!ctx.site) return null;
  const site = ctx.site;
  let reglage = ctx.cache.get(site.id);
  if (!reglage) {
    reglage = lireReglageSite(db, site.id);
    ctx.cache.set(site.id, reglage);
  }
  const { mode, etiquette } = await reglage.catch((): ReglageSite => ({ mode: MODE_TOP10_DEFAUT, etiquette: ETIQUETTE_PRIORITAIRE_DEFAUT }));
  if (mode === "desactive") return null;
  const plan: PlanTop10 = {
    siteId: site.id,
    pays: (site.country ?? "").trim().toLowerCase(),
    keywordId: ctx.keywordId,
    appareil: ctx.device,
    codeLieu: ctx.locationCode,
    mode,
    prioritaire: false,
    positionAvant: null,
  };
  if (mode !== "prioritaires_et_chutes") return plan;
  plan.prioritaire = parseTags(ctx.tags).includes(etiquette);
  try {
    const precedents = await db.seoRankCheck.findMany({
      where: { keywordId: ctx.keywordId, device: ctx.device, locationCode: ctx.locationCode, ...READABLE_CHECK },
      orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
      select: { position: true, status: true, depthRead: true },
      take: RELEVES_PRECEDENTS_MAX,
    });
    // Un relevé non mesuré (page lue en partie…) ne masque pas la position d'avant : sinon la chute passerait inaperçue.
    plan.positionAvant = precedents.find((r) => measureCheck(r) !== "unknown")?.position ?? null;
  } catch (err) {
    console.error(`[serp-top10] position précédente illisible (mot-clé ${ctx.keywordId}) :`, err instanceof Error ? err.message : "erreur inconnue");
  }
  return plan;
}

// ─────────────────────────────────────────────────────────────
// Temps 2 : écriture (après l'écriture du relevé de position)
// ─────────────────────────────────────────────────────────────

export type RaisonTop10 = "ecrit" | "aucun_plan" | "non_retenu" | "deja_enregistre" | "erreur";

export interface BilanTop10 {
  ecrit: boolean;
  raison: RaisonTop10;
}

export interface ReleveTop10Recu {
  parsed: ParsedSerp;
  /** Position du site telle que calculée pour le relevé (1-100, portée du site respectée) et sa page. */
  own: { position: number | null; url: string | null };
}

/**
 * Écrit UNE ligne SerpCheck pour ce relevé (pas une par semaine). Idempotent : une ligne existe déjà pour (mot-clé, appareil, lieu,
 * date du relevé) = rien n'est écrit. Peut lever (voir l'enveloppe).
 */
export async function enregistrerTop10(db: DbTop10, plan: PlanTop10 | null, releve: ReleveTop10Recu): Promise<BilanTop10> {
  if (!plan || plan.codeLieu <= 0) return { ecrit: false, raison: "aucun_plan" }; // codeLieu 0 = lignes héritées, jamais purgées
  if (!doitEnregistrerTop10({ mode: plan.mode, prioritaire: plan.prioritaire, positionAvant: plan.positionAvant, positionApres: releve.own.position })) {
    return { ecrit: false, raison: "non_retenu" };
  }
  const { parsed, own } = releve;
  const existante = await db.serpCheck.findFirst({
    where: { keywordId: plan.keywordId, appareil: plan.appareil, codeLieu: plan.codeLieu, checkedAt: parsed.checkedAt },
    select: { id: true },
  });
  if (existante) return { ecrit: false, raison: "deja_enregistre" };
  const { results, blocs } = serialiserPageSerp(analyserPageSerp(parsed));
  await db.serpCheck.create({
    data: {
      keywordId: plan.keywordId,
      country: plan.pays,
      appareil: plan.appareil,
      codeLieu: plan.codeLieu,
      siteId: plan.siteId,
      ownPosition: own.position,
      ownUrl: own.url,
      results,
      blocs,
      checkedAt: parsed.checkedAt,
    },
  });
  return { ecrit: true, raison: "ecrit" };
}

/** Enveloppe appelée par le relevé : ne lève jamais (le relevé de positions est déjà écrit et payé). */
export async function enregistrerTop10MeilleurEffort(db: DbTop10, plan: PlanTop10 | null, releve: ReleveTop10Recu): Promise<BilanTop10> {
  try {
    return await enregistrerTop10(db, plan, releve);
  } catch (err) {
    console.error(`[serp-top10] top 10 non enregistré${plan ? ` (mot-clé ${plan.keywordId})` : ""} :`, err instanceof Error ? err.message : "erreur inconnue");
    return { ecrit: false, raison: "erreur" };
  }
}

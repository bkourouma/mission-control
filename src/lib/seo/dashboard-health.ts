/**
 * Bloc « Santé du site » : lecture GROUPÉE des audits pour un ou plusieurs sites en un nombre FIXE de requêtes
 * (3, quel que soit le nombre de sites) : les 2 derniers audits réussis par site (colonnes minimales, sans page ni problème),
 * audits en file ou en cours, derniers échecs. Le calcul est dans `dashboard-logic.ts` (`buildHealthBlock`, pur).
 */
import { prisma } from "@/lib/db";
import { buildHealthBlock, type HealthAuditRow } from "@/lib/seo/dashboard-logic";
import type { HealthBlock } from "@/lib/seo/dashboard-types";

/** Identifiants de sites par requête à rang (bien en dessous de la limite de variables liées de SQLite). */
const SITE_ID_BATCH = 500;

interface RankedRow {
  siteId: string;
  finishedAt: number | bigint | string | Date | null;
  healthScore: number | bigint | null;
  optimizationScore: number | bigint | null;
  errorCount: number | bigint;
  warningCount: number | bigint;
  noticeCount: number | bigint;
  pagesCrawled: number | bigint;
}

/** SQLite rend les dates en millisecondes entières (ou en texte ISO selon l'écriture) : on convertit sans rien inventer. */
function toDate(v: RankedRow["finishedAt"]): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  const d = typeof v === "string" && !/^-?\d+(\.\d+)?$/.test(v) ? new Date(v) : new Date(Number(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Les DEUX derniers audits réussis de chaque site (dernier et précédent), sans rien lire d'autre.
 * Choix : requête à rang (`ROW_NUMBER() OVER (PARTITION BY siteId ...)`, fonctions de fenêtre de SQLite) plutôt qu'une borne de
 * date : le volume lu est exactement borné à 2 lignes par site, quel que soit l'âge des audits (les audits purgés gardent leur
 * ligne). Les identifiants de sites sont des PARAMÈTRES LIÉS (jamais insérés dans le texte SQL) ; au-delà de 500 sites, une
 * requête de plus par tranche de 500. Résultat : du plus récent au plus ancien, par site.
 */
async function loadLatestSuccesses(ids: string[]): Promise<Map<string, HealthAuditRow[]>> {
  const out = new Map<string, HealthAuditRow[]>();
  for (let i = 0; i < ids.length; i += SITE_ID_BATCH) {
    const batch = ids.slice(i, i + SITE_ID_BATCH);
    const marks = batch.map(() => "?").join(", ");
    const rows = await prisma.$queryRawUnsafe<RankedRow[]>(
      `SELECT siteId, finishedAt, healthScore, optimizationScore, errorCount, warningCount, noticeCount, pagesCrawled FROM (
         SELECT siteId, finishedAt, healthScore, optimizationScore, errorCount, warningCount, noticeCount, pagesCrawled,
                ROW_NUMBER() OVER (PARTITION BY siteId ORDER BY finishedAt DESC, id DESC) AS rang
         FROM SiteAudit
         WHERE status = 'SUCCESS' AND finishedAt IS NOT NULL AND siteId IN (${marks})
       ) WHERE rang <= 2
       ORDER BY siteId, rang`,
      ...batch,
    );
    for (const r of rows) {
      const list = out.get(r.siteId) ?? [];
      list.push({
        finishedAt: toDate(r.finishedAt),
        healthScore: r.healthScore === null ? null : Number(r.healthScore),
        optimizationScore: r.optimizationScore === null ? null : Number(r.optimizationScore),
        errorCount: Number(r.errorCount),
        warningCount: Number(r.warningCount),
        noticeCount: Number(r.noticeCount),
        pagesCrawled: Number(r.pagesCrawled),
      });
      out.set(r.siteId, list);
    }
  }
  return out;
}

/**
 * Bloc de santé de chaque `Site.id` demandé (clé = Site.id). Un site sans audit donne `NO_AUDIT`.
 * Requêtes : audits réussis (à rang, 2 par site), audits en file ou en cours, derniers échecs : nombre constant.
 */
export async function loadHealthBlocks(siteIds: string[]): Promise<Map<string, HealthBlock>> {
  const ids = [...new Set(siteIds.filter(Boolean))];
  const out = new Map<string, HealthBlock>(ids.map((id) => [id, { state: "NO_AUDIT" }]));
  if (ids.length === 0) return out;

  const [successesOf, activeRows] = await Promise.all([
    loadLatestSuccesses(ids),
    prisma.siteAudit.findMany({
      where: { siteId: { in: ids }, status: { in: ["QUEUED", "RUNNING"] } },
      select: { siteId: true, status: true },
    }),
  ]);

  const activeOf = new Map<string, { queued: boolean }>();
  for (const r of activeRows) {
    const known = activeOf.get(r.siteId);
    // Un audit qui tourne l'emporte sur un audit seulement en file.
    activeOf.set(r.siteId, { queued: (known?.queued ?? true) && r.status === "QUEUED" });
  }

  // Les échecs récents pour tous les sites demandés (comparés à la date du dernier succès s'il y en a un).
  const failedRows = await prisma.siteAudit.findMany({
    where: { siteId: { in: ids }, status: "FAILED" },
    orderBy: [{ queuedAt: "desc" }, { id: "desc" }],
    select: { siteId: true, error: true, finishedAt: true, startedAt: true, queuedAt: true },
  });
  const latestFailureBySite = new Map<string, { error: string; date: Date | null }>();
  for (const r of failedRows) {
    if (!latestFailureBySite.has(r.siteId)) {
      const rawDate = r.finishedAt ?? r.startedAt ?? r.queuedAt;
      const d = rawDate instanceof Date ? rawDate : rawDate ? new Date(rawDate) : null;
      latestFailureBySite.set(r.siteId, { error: r.error ?? "", date: d });
    }
  }

  for (const id of ids) {
    const active = activeOf.get(id);
    const successes = successesOf.get(id) ?? [];
    const failure = latestFailureBySite.get(id);

    let failedMessage: string | null = null;
    if (failure) {
      if (successes.length > 0) {
        const lastSuccess = successes[0];
        const successDate = lastSuccess.finishedAt instanceof Date ? lastSuccess.finishedAt : lastSuccess.finishedAt ? new Date(lastSuccess.finishedAt) : null;
        // Un échec est récent s'il est survenu après le dernier succès
        if (!successDate || (failure.date && failure.date.getTime() > successDate.getTime())) {
          failedMessage = failure.error;
        }
      } else {
        // Aucun succès antérieur : l'échec donne l'état FAILED
        failedMessage = failure.error;
      }
    }

    out.set(id, buildHealthBlock({ successes, running: !!active, queued: active?.queued, failedMessage }));
  }
  return out;
}

/**
 * Orchestration du jeu de démonstration SEO : création (après un retrait complet, ce qui rend la commande idempotente) et
 * retrait. Tout ce qui est créé est rattaché à deux sites aux identifiants fixes (`DEMO.richId`, `DEMO.emptyId`) et à un
 * dossier à l'identifiant fixe : c'est le marqueur stable qui permet de ne retirer QUE le jeu de démonstration. Seule exception,
 * le cache global des métriques de mots-clés (`SeoKeywordMetric`), marqué par son horodatage (voir `isDemoMetricStamp`).
 *
 * Le client Prisma est le singleton de `@/lib/db` : les moteurs réutilisés (audit, Search Console, idées, effets) l'utilisent
 * aussi, il faut donc que le jeu écrive dans la même base.
 */
import { prisma } from "@/lib/db";
import { BACKLINKS_CACHE_KINDS } from "@/lib/seo/backlinks/types";
import { deleteSite } from "@/lib/seo/sites";
import { seedAudits } from "./audit";
import { BRAND_TERMS, DEMO, DEMO_SITE_IDS } from "./catalogue";
import { seedBacklinks, seedCompetitors } from "./concurrence";
import { seedAiVisibility, seedFieldData } from "./ia-terrain";
import { clearDemoMetrics, seedKeywords } from "./mots-cles";
import { dayOf, hexOf } from "./outils";
import { seedPilotage, seedQuietAlertSettings } from "./pilotage";
import { seedWriting } from "./redaction";
import { seedSearchConsole } from "./search-console";

export interface ClearSummary {
  sites: number;
  folder: boolean;
  keywords: number;
  metrics: number;
}

/** Retire le jeu de démonstration, et rien d'autre. Sans effet si rien n'a été créé. */
export async function clearSeoDemo(): Promise<ClearSummary> {
  const ids = [...DEMO_SITE_IDS];
  // Tables reliées au site sans cascade (SetNull) ou sans clé étrangère : à retirer explicitement, AVANT le site.
  const keywords = await prisma.seoKeyword.deleteMany({ where: { OR: [{ seoSiteId: { in: ids } }, { siteId: { in: ids } }] } });
  await prisma.seoKeywordList.deleteMany({ where: { siteId: { in: ids } } });
  await prisma.seoWritingDocument.deleteMany({ where: { siteId: { in: ids } } });
  await prisma.seoOutcome.deleteMany({ where: { siteId: { in: ids } } });
  await prisma.seoEvidence.deleteMany({ where: { siteId: { in: ids } } });
  await prisma.seoRankCheck.deleteMany({ where: { siteId: { in: ids } } });
  let sites = 0;
  for (const id of ids) {
    if (!(await prisma.site.findUnique({ where: { id }, select: { id: true } }))) continue;
    await deleteSite(id, { pauseMs: 0 });
    sites++;
  }
  const metrics = await clearDemoMetrics(prisma);
  // Relevés de backlinks en cache (cache global, clé = domaine du site de démonstration) : retirés avec le jeu.
  await prisma.seoLabsCache.deleteMany({ where: { kind: { in: Object.values(BACKLINKS_CACHE_KINDS) }, target: { startsWith: `${DEMO.richDomain}|` } } });
  await prisma.seoLabsCache.deleteMany({ where: { kind: BACKLINKS_CACHE_KINDS.summary, target: DEMO.richDomain } });
  // Le dossier n'est retiré que s'il est vide : un site réel que l'utilisateur y aurait rangé le garde en place.
  let folder = false;
  const existing = await prisma.siteFolder.findUnique({ where: { id: DEMO.folderId }, select: { id: true, _count: { select: { sites: true } } } });
  if (existing && existing._count.sites === 0) {
    await prisma.siteFolder.delete({ where: { id: DEMO.folderId } });
    folder = true;
  }
  return { sites, folder, keywords: keywords.count, metrics };
}

export interface SeedSummary {
  richSiteId: string;
  emptySiteId: string;
  counts: Record<string, number>;
}

/** Crée le jeu complet. Retire d'abord l'éventuel jeu précédent : deux passages donnent le même contenu, sans doublon. */
export async function seedSeoDemo(options: { now?: Date } = {}): Promise<SeedSummary> {
  const now = options.now ?? new Date();
  const today = dayOf(now);
  await clearSeoDemo();

  const lastFolder = await prisma.siteFolder.aggregate({ _max: { position: true } });
  await prisma.siteFolder.create({ data: { id: DEMO.folderId, name: DEMO.folderName, position: (lastFolder._max.position ?? -1) + 1 } });

  const richId = DEMO.richId;
  await prisma.site.create({
    data: {
      id: richId,
      name: DEMO.richName,
      domain: DEMO.richDomain,
      scope: "DOMAIN",
      scopeValue: DEMO.richDomain,
      country: "ci",
      language: "fr",
      city: "Abidjan",
      // Propriété Search Console renseignée : sans elle, les écrans Search Console affichent « aucune propriété ».
      gscProperty: `sc-domain:${DEMO.richDomain}`,
      // Pas d'identifiant GA4 : l'import GA4 ne tentera aucun appel ; les données GA4 du jeu restent affichées.
      ga4PropertyId: null,
      folderId: DEMO.folderId,
      brandTerms: JSON.stringify(BRAND_TERMS),
      indexNowKey: hexOf("indexnow-demo-immobilier", 32),
      webVitalsKey: `wv_demo_${hexOf("web-vitals-demo-immobilier", 24)}`,
    },
  });
  await prisma.site.create({
    data: { id: DEMO.emptyId, name: DEMO.emptyName, domain: DEMO.emptyDomain, scope: "DOMAIN", scopeValue: DEMO.emptyDomain, country: "ci", language: "fr", folderId: DEMO.folderId },
  });

  // Site presque vide : réglages prudents (ni audit planifié, ni sonde, ni alerte) et deux mots-clés seulement proposés.
  await prisma.siteAuditSettings.create({ data: { siteId: DEMO.emptyId, frequency: "MANUAL" } });
  await seedQuietAlertSettings(prisma, DEMO.emptyId, null);
  for (const query of ["agence immobilière yamoussoukro", "location maison yamoussoukro"]) {
    await prisma.seoKeyword.create({ data: { siteId: DEMO.emptyId, seoSiteId: DEMO.emptyId, siteDomain: DEMO.emptyDomain, query, status: "PROPOSED", source: "manual", tags: "[]" } });
  }

  const audits = await seedAudits(prisma, richId, today);
  const gsc = await seedSearchConsole(prisma, richId, today);
  const kw = await seedKeywords(prisma, richId, today);
  const competitors = await seedCompetitors(prisma, richId, today);
  const backlinks = await seedBacklinks(prisma, richId, today);
  const writing = await seedWriting(prisma, richId, today);
  const ai = await seedAiVisibility(prisma, richId, today);
  const field = await seedFieldData(prisma, richId, today);
  const pilotage = await seedPilotage(prisma, richId, now, kw.keywordIds, audits.auditIds.last, audits.auditIds.previous);

  return {
    richSiteId: richId,
    emptySiteId: DEMO.emptyId,
    counts: {
      auditPages: audits.pages,
      pageSpeedMeasures: audits.speedMeasures,
      gscRows: gsc.rows,
      gscDays: gsc.days,
      ga4Rows: gsc.ga4Rows,
      keywords: kw.keywords,
      rankChecks: kw.checks,
      keywordMetricsCreated: kw.metricsCreated,
      paaQuestions: kw.paa,
      competitors: competitors.competitors,
      competitorSnapshots: competitors.snapshots,
      competitorPages: competitors.pages,
      backlinkSnapshots: backlinks.snapshots,
      writingDocuments: writing.documents,
      writingVersions: writing.versions,
      aiPrompts: ai.prompts,
      aiRuns: ai.runs,
      aiResults: ai.results,
      botVisitRows: field.botRows,
      aiReferralRows: field.referralRows,
      webVitalRows: field.vitalRows,
      indexNowSubmissions: field.indexNow,
      ...Object.fromEntries(Object.entries(pilotage).map(([k, v]) => [`pilotage_${k}`, v])),
    },
  };
}

/**
 * Pilotage du site riche : réglages et règles d'alertes, alertes à des états variés, idées (calculées par le vrai moteur
 * `refreshIdeas`, puis score d'opportunité), tâches, un rapport avec une production, des recommandations à des statuts variés
 * et deux actions terminées dont l'effet est mesuré (SeoOutcome J+7 et J+28, calculés avec `assessOutcome`).
 *
 * Prudence (aucun envoi réel) :
 *  - réglages d'alertes du site DÉSACTIVÉS (ni sonde des pages, ni WhatsApp, ni rappel de tâche, ni e-mail) ;
 *  - toutes les alertes portent `notifiedAt` : le moteur ne les renverra pas ;
 *  - rapport sans planification ni compte d'envoi ; sa production a une clé « manuelle » (jamais reprise par le tick) ;
 *  - aucune recommandation dans un état qui déclenche un agent ou une PR (APPROVED, IN_PROGRESS, PR_OPEN…).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { breakdownOfRow, loadOpportunityContext } from "@/lib/seo/actions/opportunity-context";
import { refreshIdeas } from "@/lib/seo/actions/refresh";
import { ideaDedupKey } from "@/lib/seo/actions/types";
import {
  competitorAheadKey,
  customAlertKey,
  digestKey,
  leaveTop10Key,
  newBlockingIssueKey,
  newKeywordsKey,
  pageErrorKey,
  positionDropKey,
  serializeAlertDetail,
  trafficAnomalyKey,
  trafficDropKey,
  type AlertDetail,
} from "@/lib/seo/alerts/types";
import { anomalyExplanation, anomalySeverity, anomalyTitle, REFERENCE_WEEKS, weekdayName, type AnomalyFinding } from "@/lib/seo/alerts/anomaly";
import { assessOutcome, captureOutcomeBaseline, scheduleOutcomeMeasurements, type OutcomeSnapshot } from "@/lib/seo/operations/effets";
import { manualRunKey } from "@/lib/seo/reports/run-state";
import { periodFor, templateBlocks } from "@/lib/seo/reports/types";
import { fingerprintOf } from "@/lib/seo/superviseur/empreinte";
import type { RecommendationSource } from "@/lib/seo/superviseur/types";
import { ANOMALY_DAYS_AGO, BOOST_APPLIED_DAYS_AGO, BOOSTED_PAGE, COMPETITORS, DEMO, urlOf } from "./catalogue";
import { rankWeeks } from "./mots-cles";
import { addDays, at, dayOf } from "./outils";

const DAY_MS = 86_400_000;

/** Réglages d'alertes prudents, aussi posés sur le site vide (sans eux, la sonde des pages viserait le domaine fictif). */
export async function seedQuietAlertSettings(prisma: PrismaClient, siteId: string, emailTo: string | null): Promise<void> {
  await prisma.seoSiteAlertSettings.create({
    data: { siteId, enabled: false, taskReminders: false, weeklyDigest: false, emailEnabled: false, emailTo },
  });
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

async function positionsOf(prisma: PrismaClient, keywordId: string, device: "mobile" | "desktop", weeks: string[]): Promise<(number | null)[]> {
  const rows = await prisma.seoRankCheck.findMany({ where: { keywordId, device, weekStart: { in: weeks } }, select: { weekStart: true, position: true } });
  const byWeek = new Map(rows.map((r) => [r.weekStart, r.position]));
  return weeks.map((w) => byWeek.get(w) ?? null);
}

export interface PilotageSeedResult {
  alerts: number;
  rules: number;
  ideas: number;
  tasks: number;
  reports: number;
  recommendations: number;
  outcomes: number;
}

export async function seedPilotage(
  prisma: PrismaClient,
  siteId: string,
  now: Date,
  keywordIds: Map<string, string>,
  lastAuditId: string,
  previousAuditId: string,
): Promise<PilotageSeedResult> {
  const today = dayOf(now);
  await seedQuietAlertSettings(prisma, siteId, `alertes@${DEMO.richDomain}`);

  // ── Règles personnalisées ──
  const ruleKeyword = keywordIds.get("prix loyer abidjan")!;
  const ruleOnKeyword = await prisma.seoAlertRule.create({
    data: { siteId, name: "Guide des loyers : perte de 3 places", target: "keyword", keywordId: ruleKeyword, condition: "drop", threshold: 3, device: "mobile", createdAt: at(today, -50, 11) },
  });
  await prisma.seoAlertRule.create({
    data: { siteId, name: "Pages vente : entrée dans le top 3", target: "tag", tag: "vente", condition: "enter_top", threshold: 3, device: null, createdAt: at(today, -50, 11, 5) },
  });

  // ── Alertes ──
  const weeks = rankWeeks(today);
  const lastWeek = weeks.at(-1)!;
  const prevWeek = weeks.at(-2)!;
  const kwDrop = keywordIds.get("location appartement abidjan")!;
  const kwLeave = keywordIds.get("agence immobilière abidjan")!;
  const [dropBefore, dropAfter] = await positionsOf(prisma, kwDrop, "mobile", [prevWeek, lastWeek]);
  const [leaveBefore, leaveAfter] = await positionsOf(prisma, kwLeave, "desktop", [prevWeek, lastWeek]);
  const [ruleBefore, ruleAfter] = await positionsOf(prisma, ruleKeyword, "mobile", [prevWeek, lastWeek]);

  const lastIssues = await prisma.auditIssue.findMany({ where: { auditId: lastAuditId, severity: "ERROR" }, select: { checkId: true }, distinct: ["checkId"] });
  const prevIssues = new Set((await prisma.auditIssue.findMany({ where: { auditId: previousAuditId, severity: "ERROR" }, select: { checkId: true }, distinct: ["checkId"] })).map((i) => i.checkId));
  const blockingCheck = (lastIssues.find((i) => !prevIssues.has(i.checkId)) ?? lastIssues[0])?.checkId ?? "http-4xx";
  const blockingPages = await prisma.auditIssue.count({ where: { auditId: lastAuditId, checkId: blockingCheck } });

  // Variation inhabituelle du trafic (panne de l'hébergeur, jour annoté) : même forme que le détecteur (anomaly-eval.ts), calculée
  // sur les clics « tous appareils » réellement semés (jour évalué contre les 8 mêmes jours de semaine précédents).
  const anomalyDay = addDays(today, -ANOMALY_DAYS_AGO);
  const anomalyRefs = Array.from({ length: REFERENCE_WEEKS }, (_, k) => addDays(anomalyDay, -7 * (k + 1)));
  const anomalyRows = await prisma.gscDay.findMany({ where: { siteId, device: "ALL", date: { in: [anomalyDay, ...anomalyRefs] } }, select: { date: true, clicks: true } });
  const anomalyClicks = new Map(anomalyRows.map((r) => [r.date, r.clicks]));
  const anomalyValue = anomalyClicks.get(anomalyDay) ?? 0;
  const anomalyMedian = medianOf(anomalyRefs.map((d) => anomalyClicks.get(d) ?? 0));
  const anomalyMad = medianOf(anomalyRefs.map((d) => Math.abs((anomalyClicks.get(d) ?? 0) - anomalyMedian)));
  const anomalyFinding: AnomalyFinding = {
    metric: "clicks",
    day: anomalyDay,
    weekday: weekdayName(anomalyDay),
    value: anomalyValue,
    median: anomalyMedian,
    z: (anomalyValue - anomalyMedian) / Math.max(1.4826 * anomalyMad, 0.1 * anomalyMedian, 1),
    pctChange: ((anomalyValue - anomalyMedian) / anomalyMedian) * 100,
    direction: anomalyValue > anomalyMedian ? "hausse" : "baisse",
  };

  const brokenUrl = urlOf("/location/appartement-treichville");
  type AlertSeed = {
    kind: string;
    dedupKey: string;
    subject: string;
    title: string;
    detail: AlertDetail;
    severity: "info" | "warning" | "critical";
    status: "OPEN" | "SEEN" | "RESOLVED";
    firstDaysAgo: number;
    lastDaysAgo: number;
    autoResolved?: boolean;
    ruleId?: string;
  };
  const alerts: AlertSeed[] = [
    {
      kind: "page_error",
      dedupKey: pageErrorKey({ siteId, url: brokenUrl, since: addDays(today, -6) }),
      subject: brokenUrl,
      title: "Page importante en erreur : /location/appartement-treichville",
      detail: { before: 200, after: 404, unit: "code HTTP", page: brokenUrl, note: "La page répond 404 depuis deux passages de la sonde." },
      severity: "critical",
      status: "OPEN",
      firstDaysAgo: 6,
      lastDaysAgo: 0,
    },
    {
      kind: "position_drop",
      dedupKey: positionDropKey({ siteId, keywordId: kwDrop, device: "mobile", weekStart: lastWeek }),
      subject: "location appartement abidjan",
      title: "Chute de position : location appartement abidjan (mobile)",
      detail: { before: dropBefore ?? 6, after: dropAfter ?? 12, unit: "place", device: "mobile", keyword: "location appartement abidjan", page: urlOf("/location") },
      severity: "warning",
      status: "OPEN",
      firstDaysAgo: 3,
      lastDaysAgo: 3,
    },
    {
      kind: "leave_top10",
      dedupKey: leaveTop10Key({ siteId, keywordId: kwLeave, device: "desktop", weekStart: lastWeek }),
      subject: "agence immobilière abidjan",
      title: "Sortie du top 10 : agence immobilière abidjan (ordinateur)",
      detail: { before: leaveBefore ?? 9, after: leaveAfter ?? 13, unit: "place", device: "desktop", keyword: "agence immobilière abidjan" },
      severity: "warning",
      status: "SEEN",
      firstDaysAgo: 3,
      lastDaysAgo: 3,
    },
    {
      kind: "competitor_ahead",
      dedupKey: competitorAheadKey({ siteId, keywordId: kwDrop, device: "mobile", domain: COMPETITORS[0]!.domain, weekStart: lastWeek }),
      subject: "location appartement abidjan",
      title: `${COMPETITORS[0]!.name} passe devant sur « location appartement abidjan »`,
      detail: { before: dropBefore ?? 6, after: dropAfter ?? 12, unit: "place", device: "mobile", keyword: "location appartement abidjan", note: `${COMPETITORS[0]!.domain} est désormais classé devant le site.` },
      severity: "warning",
      status: "OPEN",
      firstDaysAgo: 3,
      lastDaysAgo: 3,
    },
    {
      kind: "traffic_drop",
      dedupKey: trafficDropKey({ siteId, weekStart: lastWeek }),
      subject: DEMO.richDomain,
      title: "Baisse du trafic Search Console sur la semaine",
      detail: { before: 412, after: 251, unit: "clic", note: "Baisse brutale depuis quatre jours, toutes pages confondues." },
      severity: "critical",
      status: "OPEN",
      firstDaysAgo: 1,
      lastDaysAgo: 1,
    },
    {
      kind: "traffic_anomaly",
      dedupKey: trafficAnomalyKey({ siteId, day: anomalyDay, metric: "clicks" }),
      subject: DEMO.richDomain,
      title: anomalyTitle(anomalyFinding),
      detail: { before: Math.round(anomalyMedian), after: anomalyValue, unit: "clics", note: `${anomalyExplanation(anomalyFinding)}.` },
      severity: anomalySeverity(anomalyFinding),
      status: "OPEN",
      firstDaysAgo: ANOMALY_DAYS_AGO - 2,
      lastDaysAgo: 1,
    },
    {
      kind: "new_blocking_issue",
      dedupKey: newBlockingIssueKey({ siteId, auditId: lastAuditId, checkId: blockingCheck }),
      subject: blockingCheck,
      title: "Nouveau problème bloquant après l'audit",
      detail: { before: 0, after: blockingPages, unit: "page", note: `Contrôle « ${blockingCheck} » en erreur au dernier audit.` },
      severity: "critical",
      status: "SEEN",
      firstDaysAgo: 1,
      lastDaysAgo: 1,
    },
    {
      kind: "new_keywords",
      dedupKey: newKeywordsKey({ siteId, weekStart: prevWeek }),
      subject: DEMO.richDomain,
      title: "3 nouveaux mots-clés dans le top 10",
      detail: {
        items: [
          { label: "louer appartement meublé abidjan", before: null, after: 8 },
          { label: "caution location abidjan", before: 14, after: 7 },
          { label: "prix loyer cocody", before: 12, after: 9 },
        ],
      },
      severity: "info",
      status: "RESOLVED",
      firstDaysAgo: 10,
      lastDaysAgo: 10,
    },
    {
      kind: "position_drop",
      dedupKey: positionDropKey({ siteId, keywordId: keywordIds.get("villa à vendre cocody")!, device: "mobile", weekStart: weeks.at(-4)! }),
      subject: "villa à vendre cocody",
      title: "Chute de position : villa à vendre cocody (mobile)",
      detail: { before: 7, after: 13, unit: "place", device: "mobile", keyword: "villa à vendre cocody" },
      severity: "warning",
      status: "RESOLVED",
      firstDaysAgo: 24,
      lastDaysAgo: 17,
      autoResolved: true,
    },
    {
      kind: "custom",
      dedupKey: customAlertKey({ siteId, ruleId: ruleOnKeyword.id, keywordId: ruleKeyword, device: "mobile", weekStart: lastWeek }),
      subject: "prix loyer abidjan",
      title: "Règle « Guide des loyers : perte de 3 places » déclenchée",
      detail: { before: ruleBefore ?? 2, after: ruleAfter ?? 5, unit: "place", device: "mobile", keyword: "prix loyer abidjan" },
      severity: "info",
      status: "OPEN",
      firstDaysAgo: 3,
      lastDaysAgo: 3,
      ruleId: ruleOnKeyword.id,
    },
    {
      kind: "digest",
      dedupKey: digestKey({ siteId, weekStart: lastWeek }),
      subject: DEMO.richDomain,
      title: "Récapitulatif de la semaine",
      detail: {
        items: [
          { label: "Clics Search Console", before: 2380, after: 2105 },
          { label: "Mots-clés dans le top 10", before: 9, after: 8 },
          { label: "Alertes ouvertes", before: 2, after: 5 },
        ],
      },
      severity: "info",
      status: "SEEN",
      firstDaysAgo: 3,
      lastDaysAgo: 3,
    },
  ];
  for (const a of alerts) {
    const firstSeenAt = at(today, -a.firstDaysAgo, 7, 30);
    const lastSeenAt = at(today, -a.lastDaysAgo, 7, 30);
    await prisma.seoAlert.create({
      data: {
        siteId,
        kind: a.kind,
        dedupKey: a.dedupKey,
        subject: a.subject,
        title: a.title,
        detail: serializeAlertDetail(a.detail),
        severity: a.severity,
        status: a.status,
        firstSeenAt,
        lastSeenAt,
        resolvedAt: a.status === "RESOLVED" ? new Date(lastSeenAt.getTime() + DAY_MS) : null,
        // Déjà « notifiée » : le moteur d'alertes n'enverra rien pour ces lignes de démonstration.
        notifiedAt: new Date(firstSeenAt.getTime() + 60_000),
        autoResolved: a.autoResolved ?? false,
        ruleId: a.ruleId ?? null,
      },
    });
  }
  const pageErrorAlert = await prisma.seoAlert.findUniqueOrThrow({ where: { dedupKey: alerts[0]!.dedupKey }, select: { id: true } });

  // ── Idées : vrai moteur, puis idées écrites à la main pour les états TASKED / DISMISSED ──
  await refreshIdeas(siteId, now);
  const handIdeas = [
    {
      rule: "demo-backlinks-perdus",
      subject: "forum-immo.example",
      type: "links",
      source: "serp",
      title: "Récupérer les liens perdus du forum immobilier",
      rationale: { liensPerdus: 4, domaine: "forum-immo.example" },
      priority: "medium",
      status: "TASKED",
    },
    {
      rule: "demo-strategie-bureaux",
      subject: "bureaux",
      type: "strategy",
      source: "gsc",
      title: "Créer une rubrique « bureaux à louer au Plateau »",
      rationale: { impressions90j: 1840, pagesDediees: 0 },
      priority: "low",
      status: "DISMISSED",
    },
  ] as const;
  for (const h of handIdeas) {
    await prisma.seoIdea.create({
      data: {
        siteId,
        dedupKey: ideaDedupKey({ siteId, rule: h.rule, subject: h.subject }),
        type: h.type,
        source: h.source,
        title: h.title,
        rationale: JSON.stringify(h.rationale),
        priority: h.priority,
        status: h.status,
        createdAt: at(today, -20, 8),
        lastSeenAt: now,
      },
    });
  }
  // Scores : ceux du vrai moteur, posés par `refreshIdeas`, sont conservés tels quels. Les deux idées écrites à la main ne sont pas
  // produites par un générateur : leur score est calculé par les fonctions réelles de l'application (règle inconnue : « non calculé »).
  const opportunityCtx = await loadOpportunityContext(siteId);
  for (const h of handIdeas) {
    const row = await prisma.seoIdea.findFirst({ where: { siteId, dedupKey: ideaDedupKey({ siteId, rule: h.rule, subject: h.subject }) } });
    if (row) await prisma.seoIdea.update({ where: { id: row.id }, data: { opportunityScore: breakdownOfRow(row, opportunityCtx).score } });
  }
  const ideas = await prisma.seoIdea.findMany({ where: { siteId }, orderBy: [{ createdAt: "asc" }, { dedupKey: "asc" }] });
  const generated = ideas.filter((i) => !i.dedupKey.includes(":demo-") && i.status === "NEW");
  const ideaForTask = generated.find((i) => i.priority === "high") ?? generated[0] ?? null;
  if (ideaForTask) await prisma.seoIdea.update({ where: { id: ideaForTask.id }, data: { status: "TASKED" } });
  const linksIdea = ideas.find((i) => i.dedupKey.includes(":demo-backlinks-perdus:"))!;

  // ── Tâches ──
  const tasks = [
    ...(ideaForTask
      ? [{ title: ideaForTask.title, type: ideaForTask.type, priority: "HIGH", status: "DOING", sourceKind: "idea", sourceId: ideaForTask.id, page: ideaForTask.page, keyword: ideaForTask.keyword, dueDate: addDays(today, 5), assignee: "Mariam" }]
      : []),
    { title: linksIdea.title, type: "links", priority: "NORMAL", status: "TODO", sourceKind: "idea", sourceId: linksIdea.id, page: null, keyword: null, dueDate: addDays(today, 12), assignee: null },
    { title: "Rediriger /location/appartement-treichville vers /location", type: "technical", priority: "URGENT", status: "TODO", sourceKind: "alert", sourceId: pageErrorAlert.id, page: brokenUrl, keyword: null, dueDate: addDays(today, -1), assignee: "Équipe web" },
    { title: "Ajouter le guide des loyers 2026 au menu principal", type: "ux", priority: "LOW", status: "DONE", sourceKind: "manual", sourceId: null, page: urlOf(BOOSTED_PAGE), keyword: "prix loyer abidjan", dueDate: addDays(today, -30), assignee: "Mariam" },
  ];
  for (const [i, t] of tasks.entries()) {
    await prisma.seoTask.create({
      data: {
        siteId,
        title: t.title,
        description: t.sourceKind === "manual" ? "Lien direct depuis l'en-tête du site, sur ordinateur et mobile." : null,
        type: t.type,
        assignee: t.assignee,
        dueDate: t.dueDate,
        priority: t.priority,
        status: t.status,
        completedAt: t.status === "DONE" ? at(today, -31, 16) : null,
        sourceKind: t.sourceKind,
        sourceId: t.sourceId,
        page: t.page,
        keyword: t.keyword,
        createdAt: at(today, -(36 - i * 8), 10),
      },
    });
  }

  // ── Rapport et une production ──
  const report = await prisma.seoReport.create({
    data: {
      siteId,
      name: "Rapport mensuel Démo Immobilier",
      template: "monthly",
      blocks: JSON.stringify(templateBlocks("monthly")),
      schedule: "none",
      recipients: JSON.stringify([`direction@${DEMO.richDomain}`]),
      senderAccountId: null,
      autoSend: false,
      periodPreset: "last_month",
      createdAt: at(today, -40, 9),
    },
  });
  const period = periodFor("last_month", now);
  await prisma.seoReportRun.create({
    data: {
      reportId: report.id,
      siteId,
      periodStart: period.start,
      periodEnd: period.end,
      status: "READY",
      summary: [
        "Les clics Search Console progressent de 8 % sur le mois, portés par le guide des loyers 2026.",
        "La requête de marque reste stable ; les requêtes hors marque gagnent 11 %.",
        "Trois pages répondent 404 depuis le dernier audit : une redirection est prévue.",
        "Abidjan Habitat gagne du terrain sur « location appartement abidjan ».",
        "Priorité du mois prochain : les fiches d'annonces sans description.",
      ].join("\n"),
      pdfPath: null,
      dedupKey: manualRunKey(report.id, period, "de30de30de30"),
      createdAt: at(today, -2, 8),
    },
  });

  // ── Recommandations ──
  type RecSeed = {
    key: string;
    source: RecommendationSource;
    title: string;
    detail: string;
    rationale: string;
    page: string | null;
    priority: "HIGH" | "MEDIUM" | "LOW";
    effort: "SMALL" | "MEDIUM" | "LARGE";
    kind: "CODE" | "WORDPRESS_DRAFT" | "EXTERNAL_MANUAL" | "EXTERNAL_AUTO";
    status: "PROPOSED" | "DISMISSED" | "FAILED";
    createdDaysAgo: number;
    dismissReason?: string;
    lastError?: string;
  };
  const recs: RecSeed[] = [
    { key: "redirect-404", source: "AUDIT", title: "Rediriger les trois pages en 404", detail: "Ajouter des redirections 301 vers les pages de catégorie équivalentes.", rationale: "3 pages en 404 reçoivent encore des liens internes et des liens externes.", page: brokenUrl, priority: "HIGH", effort: "SMALL", kind: "CODE", status: "PROPOSED", createdDaysAgo: 1 },
    { key: "ai-visibility-faq", source: "AI_VISIBILITY", title: "Ajouter une FAQ sur la caution pour être cité par les IA", detail: "Répondre en une phrase claire à « combien de mois de caution à Abidjan ».", rationale: "Le site n'est cité dans aucune réponse sur la caution, ses concurrents le sont 4 fois sur 6.", page: urlOf("/blog/caution-loyer-abidjan"), priority: "MEDIUM", effort: "SMALL", kind: "WORDPRESS_DRAFT", status: "PROPOSED", createdDaysAgo: 6 },
    { key: "disavow-annuaires", source: "BACKLINKS", title: "Désavouer les annuaires de liens artificiels", detail: "Les deux domaines sont déjà dans le fichier de désaveu.", rationale: "Liens sans valeur, risque faible.", page: null, priority: "LOW", effort: "SMALL", kind: "EXTERNAL_MANUAL", status: "DISMISSED", createdDaysAgo: 20, dismissReason: "Déjà traité dans le fichier de désaveu." },
    { key: "meta-annonces", source: "AUDIT", title: "Rédiger la méta-description des annonces ref-1020 à ref-1025", detail: "Six fiches d'annonces n'ont ni description ni prix.", rationale: "Pages indexées sans extrait maîtrisé.", page: urlOf("/annonces/ref-1020"), priority: "MEDIUM", effort: "MEDIUM", kind: "WORDPRESS_DRAFT", status: "FAILED", createdDaysAgo: 9, lastError: "Aucune connexion WordPress n'est configurée pour ce site." },
  ];
  for (const r of recs) {
    await prisma.seoRecommendation.create({
      data: {
        siteId,
        source: r.source,
        fingerprint: fingerprintOf({ siteId, source: r.source, key: r.key }),
        title: r.title,
        detail: r.detail,
        rationale: r.rationale,
        pageUrl: r.page,
        priority: r.priority,
        effort: r.effort,
        kind: r.kind,
        status: r.status,
        dismissReason: r.dismissReason ?? null,
        lastError: r.lastError ?? null,
        decidedAt: r.status === "DISMISSED" || r.status === "FAILED" ? at(today, -r.createdDaysAgo + 1, 10) : null,
        firstSeenAt: at(today, -r.createdDaysAgo, 6),
        lastSeenAt: at(today, -1, 6),
        seenCount: r.createdDaysAgo + 1,
        createdAt: at(today, -r.createdDaysAgo, 6),
      },
    });
  }

  // ── Deux actions terminées, effet mesuré ──
  const done = [
    {
      key: "boost-guide-loyers",
      source: "SEARCH_CONSOLE" as const,
      title: "Enrichir le guide des loyers 2026 (tableau par quartier)",
      page: urlOf(BOOSTED_PAGE),
      appliedDaysAgo: BOOST_APPLIED_DAYS_AGO,
      log: "Tableau des loyers par quartier ajouté, titre et méta-description réécrits, mise en ligne vérifiée.",
    },
    {
      key: "maillage-location",
      source: "POSITIONS" as const,
      title: "Renforcer le maillage interne de la page Location",
      page: urlOf("/location"),
      appliedDaysAgo: 13,
      log: "Liens ajoutés depuis les 8 pages quartiers et les 5 articles les plus lus vers /location.",
    },
  ];
  for (const d of done) {
    const appliedAt = at(today, -d.appliedDaysAgo, 14);
    const rec = await prisma.seoRecommendation.create({
      data: {
        siteId,
        source: d.source,
        fingerprint: fingerprintOf({ siteId, source: d.source, key: d.key }),
        title: d.title,
        detail: d.log,
        rationale: "Page en position 6 à 12 avec beaucoup d'impressions et peu de clics.",
        pageUrl: d.page,
        priority: "HIGH",
        effort: "MEDIUM",
        kind: "EXTERNAL_MANUAL",
        status: "PROPOSED",
        firstSeenAt: at(today, -d.appliedDaysAgo - 2, 6),
        lastSeenAt: at(today, -d.appliedDaysAgo - 1, 6),
        createdAt: at(today, -d.appliedDaysAgo - 2, 6),
      },
    });
    // Moteur réel : instantané de référence AVANT l'action, puis fenêtres J+7, J+28 et J+56.
    await captureOutcomeBaseline(rec.id, at(today, -d.appliedDaysAgo - 1, 9));
    await prisma.seoRecommendation.update({ where: { id: rec.id }, data: { status: "DONE", decidedAt: at(today, -d.appliedDaysAgo - 1, 10) } });
    await prisma.seoActionRun.create({
      data: { recommendationId: rec.id, kind: "EXTERNAL_MANUAL", status: "SUCCEEDED", startedAt: new Date(appliedAt.getTime() - 3_600_000), finishedAt: appliedAt, log: d.log, costUsd: null },
    });
    await scheduleOutcomeMeasurements(rec.id, appliedAt);
    await measureDueOutcomes(prisma, rec.id, now);
  }
  const outcomes = await prisma.seoOutcome.count({ where: { siteId } });

  return {
    alerts: alerts.length,
    rules: 2,
    ideas: await prisma.seoIdea.count({ where: { siteId } }),
    tasks: tasks.length,
    reports: 1,
    recommendations: recs.length + done.length,
    outcomes,
  };
}

// ─────────────────────────────────────────────────────────────
// Mesure des fenêtres échues, limitée aux recommandations de démonstration (reprend `runOutcomeMeasurements` sans objectifs
// métier, pour ne jamais toucher les autres sites).
// ─────────────────────────────────────────────────────────────

async function snapshotOf(prisma: PrismaClient, siteId: string, pageUrl: string | null, end: Date, days: number): Promise<OutcomeSnapshot> {
  const to = dayOf(end);
  const from = dayOf(new Date(end.getTime() - (days - 1) * DAY_MS));
  const where = { siteId, date: { gte: from, lte: to } };
  const select = { date: true, clicks: true, impressions: true, positionSum: true } as const;
  const gsc = await prisma.gscPageDay.findMany({ where: { ...where, ...(pageUrl ? { page: pageUrl } : {}) }, select });
  const ga4 = await prisma.ga4DailyPage.findMany({ where: { ...where, ...(pageUrl ? { landingPage: new URL(pageUrl).pathname } : {}) }, select: { date: true, sessions: true, conversions: true } });
  const control = pageUrl ? await prisma.gscPageDay.findMany({ where: { ...where, page: { not: pageUrl } }, select }) : [];
  return { from, to, pageUrl, gsc, ga4, control };
}

async function measureDueOutcomes(prisma: PrismaClient, recommendationId: string, now: Date): Promise<number> {
  const baseline = await prisma.seoOutcome.findUniqueOrThrow({ where: { recommendationId_horizonDays: { recommendationId, horizonDays: 0 } } });
  const before = JSON.parse(baseline.snapshot) as OutcomeSnapshot;
  const due = await prisma.seoOutcome.findMany({ where: { recommendationId, horizonDays: { gt: 0 }, state: "WAITING", dueAt: { lte: now } } });
  const cost = await prisma.seoActionRun.aggregate({ where: { recommendationId }, _sum: { costUsd: true } });
  let measured = 0;
  for (const item of due) {
    const windowDays = Math.min(28, item.horizonDays);
    const endpoint = new Date(item.appliedAt!.getTime() + item.horizonDays * DAY_MS);
    const after = await snapshotOf(prisma, item.siteId, before.pageUrl, endpoint, windowDays);
    const comparison = assessOutcome(before, after, windowDays);
    const baselineAgeDays = (item.appliedAt!.getTime() - baseline.baselineAt.getTime()) / DAY_MS;
    const assessment = { ...comparison, baselineAgeDays };
    await prisma.seoOutcome.update({
      where: { id: item.id },
      data: {
        state: assessment.state,
        snapshot: JSON.stringify(after),
        assessment: JSON.stringify(assessment),
        measuredAt: new Date(item.dueAt!.getTime() + 2 * 3_600_000),
        leaseUntil: null,
        costUsd: cost._sum.costUsd,
      },
    });
    measured++;
  }
  return measured;
}

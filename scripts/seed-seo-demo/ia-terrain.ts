/**
 * Visibilité dans les IA et mesures « de terrain » du site riche.
 *
 * - `SeoAiPrompt` (8, dont 2 avec persona), `SeoAiVisibilityRun` (3 relevés terminés), `SeoAiVisibilityResult` (une réponse par
 *   invite et par modèle : sources `VisibilitySource[]`, concurrents `CompetitorMention[]`, sentiment, rang de la marque),
 *   `SeoAiVisibilitySchedule` (hebdomadaire, SANS plafond de coût : aucun relevé automatique ne part, règle prudente du contrat).
 * - `SeoBotVisitDay` (30 jours, robots classiques et robots d'IA), `SeoAiReferralDay` (60 jours), `SeoWebVitalDay` (30 jours,
 *   plusieurs pages, mobile et ordinateur) avec `Site.webVitalsKey`, `Site.indexNowKey` et 3 envois `SeoIndexNowSubmission`.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_VISIBILITY_MODELS, type CompetitorMention, type VisibilitySource } from "@/lib/seo/ai-visibility/types";
import { BOOST_APPLIED_DAYS_AGO, COMPETITORS, DEMO, PAGES, SPEED_PATHS, urlOf } from "./catalogue";
import { addDays, at, daysFrom, isoWeekday, rngFor, round } from "./outils";

const PROMPTS: { text: string; persona: string | null; origin: "manual" | "keyword" }[] = [
  { text: "Quelle agence immobilière choisir pour louer un appartement à Cocody ?", persona: null, origin: "manual" },
  { text: "Quel est le prix moyen d'un loyer à Abidjan en 2026 ?", persona: null, origin: "keyword" },
  { text: "Comment acheter un terrain à Bingerville sans risque ?", persona: "Ivoirien de la diaspora qui vit à Paris et veut investir au pays", origin: "manual" },
  { text: "ACD ou titre foncier : quelle différence en Côte d'Ivoire ?", persona: null, origin: "keyword" },
  { text: "Quelles sont les meilleures agences immobilières à Abidjan ?", persona: null, origin: "manual" },
  { text: "Je m'installe à Abidjan avec ma famille : dans quel quartier habiter ?", persona: "Cadre expatrié muté à Abidjan avec deux enfants", origin: "manual" },
  { text: "Combien de mois de caution pour une location à Abidjan ?", persona: null, origin: "keyword" },
  { text: "Qui peut gérer la location de mon appartement à Abidjan ?", persona: null, origin: "manual" },
];

const MODEL_COST: Record<string, number> = { "perplexity/sonar": 0.014, "google/gemini-2.5-flash:online": 0.027 };

export const AI_RUN_DAYS_AGO = [21, 14, 7] as const;

export async function seedAiVisibility(prisma: PrismaClient, siteId: string, today: string): Promise<{ prompts: number; runs: number; results: number }> {
  const prompts = [];
  for (const [i, p] of PROMPTS.entries()) {
    prompts.push(await prisma.seoAiPrompt.create({ data: { siteId, text: p.text, persona: p.persona, origin: p.origin, createdAt: at(today, -30, 10, i) } }));
  }
  const models = [...DEFAULT_VISIBILITY_MODELS];
  let results = 0;
  let lastRun: { id: string; startedAt: Date } | null = null;
  for (const [r, daysAgo] of AI_RUN_DAYS_AGO.entries()) {
    const rng = rngFor(`ia:${daysAgo}`);
    const startedAt = at(today, -daysAgo, 6, 0);
    const estimate = round(prompts.length * models.reduce((s, m) => s + (MODEL_COST[m] ?? 0.03), 0), 4);
    const run = await prisma.seoAiVisibilityRun.create({
      data: {
        siteId,
        startedAt,
        finishedAt: new Date(startedAt.getTime() + 4 * 60_000),
        models: JSON.stringify(models),
        promptCount: prompts.length,
        promptsSnapshot: JSON.stringify(prompts.map((p) => ({ id: p.id, text: p.text }))),
        estimatedCostUsd: estimate,
        costUsd: 0,
        state: "DONE",
      },
    });
    const rows: Prisma.SeoAiVisibilityResultCreateManyInput[] = [];
    let cost = 0;
    for (const [i, prompt] of prompts.entries()) {
      for (const model of models) {
        // La visibilité progresse d'un relevé à l'autre ; Perplexity cite plus souvent le site.
        const pCited = 0.25 + r * 0.12 + (model.startsWith("perplexity") ? 0.15 : 0) + (i === 1 || i === 3 ? 0.25 : 0);
        const cited = rng.chance(Math.min(0.9, pCited));
        const mentioned = cited ? rng.chance(0.6) : rng.chance(0.15 + r * 0.05);
        const sources: VisibilitySource[] = [];
        const sourceHosts = ["guide-abidjan.example", COMPETITORS[0]!.domain, "wikipedia.org", COMPETITORS[1]!.domain, "notaires-ci.example"];
        const ownRank = cited ? rng.int(1, 4) : null;
        let rank = 1;
        for (const host of sourceHosts) {
          if (ownRank === rank) sources.push({ url: urlOf(i === 1 ? "/blog/prix-loyer-abidjan-2026" : i === 3 ? "/blog/acd-titre-foncier-explication" : "/"), host: DEMO.richDomain, title: i === 1 ? "Prix des loyers à Abidjan en 2026" : DEMO.richName, rank: rank++ });
          if (rng.chance(0.55)) sources.push({ url: `https://${host}/${i === 3 ? "acd" : "logement"}`, host, title: host.replace(".example", "").replace(/-/g, " "), rank: rank++ });
        }
        if (ownRank !== null && !sources.some((s) => s.host === DEMO.richDomain)) sources.push({ url: urlOf("/"), host: DEMO.richDomain, title: DEMO.richName, rank: rank++ });
        const competitors: CompetitorMention[] = COMPETITORS.flatMap((c) => {
          const inSources = sources.find((s) => s.host === c.domain);
          const inText = rng.chance(0.3);
          if (!inSources && !inText) return [];
          return [{ domain: c.domain, kind: inSources && inText ? "both" : inSources ? "source" : "text", sourceRank: inSources?.rank ?? null }];
        });
        // Comme l'analyse réelle (analyze.ts) : tonalité et rang n'existent que si la marque est nommée dans le texte.
        const sentiment = mentioned ? (rng.chance(0.7) ? "positive" : rng.chance(0.8) ? "neutral" : "negative") : null;
        const costUsd = MODEL_COST[model] ?? 0.03;
        cost += costUsd;
        rows.push({
          runId: run.id,
          promptId: prompt.id,
          promptText: prompt.text,
          model,
          cited,
          mentioned,
          sourceRank: cited ? (sources.find((s) => s.host === DEMO.richDomain)?.rank ?? null) : null,
          excerpt: mentioned
            ? `Parmi les agences d'Abidjan, Démo Immobilier publie un guide des loyers par quartier et propose la gestion locative. ${COMPETITORS[0]!.name} est aussi souvent citée.`
            : `Plusieurs agences proposent ce service à Abidjan, comme ${COMPETITORS[0]!.name} ou ${COMPETITORS[1]!.name}. Comparez les honoraires et demandez un mandat écrit.`,
          sources: JSON.stringify(sources),
          competitors: JSON.stringify(competitors),
          costUsd,
          state: "OK",
          createdAt: new Date(startedAt.getTime() + (i * models.length + models.indexOf(model) + 1) * 12_000),
          sentiment,
          brandRank: mentioned ? 1 + rng.int(0, Math.min(2, competitors.length)) : null,
        });
      }
    }
    await prisma.seoAiVisibilityResult.createMany({ data: rows });
    await prisma.seoAiVisibilityRun.update({ where: { id: run.id }, data: { costUsd: round(cost, 4) } });
    results += rows.length;
    lastRun = { id: run.id, startedAt };
  }

  // Planification hebdomadaire le lundi ; plafond non fixé : la règle prudente du contrat interdit tout relevé automatique.
  const nextMonday = addDays(today, ((8 - isoWeekday(today)) % 7) || 7);
  await prisma.seoAiVisibilitySchedule.create({
    data: { siteId, frequency: "weekly", day: 1, maxCostUsd: null, lastRunAt: lastRun?.startedAt ?? null, nextRunAt: at(nextMonday, 0, 6), lastRunId: lastRun?.id ?? null, lastError: null, createdAt: at(today, -22, 9) },
  });
  return { prompts: prompts.length, runs: AI_RUN_DAYS_AGO.length, results };
}

// ─────────────────────────────────────────────────────────────
// Robots, assistants IA, vitesse réelle, IndexNow
// ─────────────────────────────────────────────────────────────

const BOTS: { bot: string; weight: number }[] = [
  { bot: "Googlebot", weight: 1 },
  { bot: "Bingbot", weight: 0.35 },
  { bot: "GPTBot", weight: 0.4 },
  { bot: "OAI-SearchBot", weight: 0.15 },
  { bot: "ClaudeBot", weight: 0.25 },
  { bot: "PerplexityBot", weight: 0.2 },
];

const BOT_PATHS: { path: string; status: number; weight: number }[] = [
  { path: "/", status: 200, weight: 6 },
  { path: "/robots.txt", status: 200, weight: 4 },
  { path: "/sitemap.xml", status: 200, weight: 3 },
  { path: "/location", status: 200, weight: 3 },
  { path: "/blog/prix-loyer-abidjan-2026", status: 200, weight: 2.5 },
  { path: "/blog/acd-titre-foncier-explication", status: 200, weight: 2 },
  { path: "/location/appartement-cocody", status: 200, weight: 2 },
  { path: "/annonces/ref-1001", status: 200, weight: 1 },
  { path: "/annonces/ref-0999", status: 404, weight: 0.8 },
  { path: "/nos-services", status: 301, weight: 0.6 },
];

const VITALS: { metric: string; mobile: number; desktop: number; good: number; poor: number }[] = [
  { metric: "LCP", mobile: 2900, desktop: 1650, good: 2500, poor: 4000 },
  { metric: "INP", mobile: 230, desktop: 110, good: 200, poor: 500 },
  { metric: "CLS", mobile: 0.09, desktop: 0.05, good: 0.1, poor: 0.25 },
  { metric: "FCP", mobile: 2100, desktop: 1100, good: 1800, poor: 3000 },
  { metric: "TTFB", mobile: 900, desktop: 520, good: 800, poor: 1800 },
];

export async function seedFieldData(prisma: PrismaClient, siteId: string, today: string): Promise<{ botRows: number; referralRows: number; vitalRows: number; indexNow: number }> {
  const rngBot = rngFor("robots");
  const botRows: Prisma.SeoBotVisitDayCreateManyInput[] = [];
  for (const day of daysFrom(addDays(today, -29), addDays(today, -1))) {
    for (const b of BOTS) {
      for (const p of BOT_PATHS) {
        // Les robots d'IA ne lisent pas le sitemap ; ils découvrent la page 404 par d'anciens liens.
        if (b.bot !== "Googlebot" && b.bot !== "Bingbot" && p.path === "/sitemap.xml") continue;
        const hits = rngBot.roundStochastic(b.weight * p.weight * rngBot.range(0.2, 1.4));
        if (hits <= 0) continue;
        botRows.push({ siteId, day, bot: b.bot, path: p.path, status: p.status, hits });
      }
    }
  }
  await prisma.seoBotVisitDay.createMany({ data: botRows });

  const rngRef = rngFor("assistants-ia");
  const referralRows: Prisma.SeoAiReferralDayCreateManyInput[] = [];
  const SOURCES: [string, number][] = [
    ["chatgpt", 7],
    ["perplexity", 2.5],
    ["gemini", 1.8],
    ["copilot", 0.9],
    ["claude", 0.6],
    ["other", 0.4],
  ];
  const days60 = daysFrom(addDays(today, -60), addDays(today, -1));
  days60.forEach((day, t) => {
    for (const [source, base] of SOURCES) {
      const visits = rngRef.roundStochastic(base * (0.5 + t / days60.length) * rngRef.range(0.5, 1.5));
      if (visits > 0) referralRows.push({ siteId, day, source, visits });
    }
  });
  await prisma.seoAiReferralDay.createMany({ data: referralRows });

  const rngVital = rngFor("web-vitals");
  const vitalRows: Prisma.SeoWebVitalDayCreateManyInput[] = [];
  for (const day of daysFrom(addDays(today, -29), addDays(today, -1))) {
    for (const path of SPEED_PATHS) {
      for (const device of ["mobile", "desktop"] as const) {
        for (const v of VITALS) {
          const heavy = path === "/location/appartement-cocody" && v.metric === "CLS" ? 2.2 : path === "/" ? 0.9 : 1.08;
          const p75 = (device === "mobile" ? v.mobile : v.desktop) * heavy * rngVital.noise(0.12);
          const samples = rngVital.int(device === "mobile" ? 40 : 15, device === "mobile" ? 120 : 45) * (path === "/" ? 2 : 1);
          const goodShare = p75 <= v.good ? rngVital.range(0.76, 0.92) : p75 <= v.poor ? rngVital.range(0.5, 0.72) : rngVital.range(0.25, 0.45);
          const good = Math.round(samples * goodShare);
          const poor = Math.round((samples - good) * (p75 > v.poor ? 0.6 : 0.25));
          vitalRows.push({ siteId, day, path, device, metric: v.metric, p75: v.metric === "CLS" ? round(p75, 3) : Math.round(p75), goodCount: good, needsImprovementCount: samples - good - poor, poorCount: poor, samples });
        }
      }
    }
  }
  await prisma.seoWebVitalDay.createMany({ data: vitalRows });

  const published = PAGES.filter((p) => (p.kind === "blog" || p.kind === "listing") && (p.status ?? 200) === 200).map((p) => urlOf(p.path));
  await prisma.seoIndexNowSubmission.createMany({
    data: [
      { siteId, urlCount: 1, urlsSample: JSON.stringify([urlOf("/blog/louer-appartement-meuble-abidjan")]), httpStatus: 200, ok: true, error: null, createdAt: at(today, -60, 11, 2) },
      { siteId, urlCount: 31, urlsSample: JSON.stringify(published.slice(0, 20)), httpStatus: 202, ok: true, error: null, createdAt: at(today, -BOOST_APPLIED_DAYS_AGO, 15, 4) },
      { siteId, urlCount: 2, urlsSample: JSON.stringify([urlOf("/annonces/ref-1029"), urlOf("/annonces/ref-1030")]), httpStatus: 403, ok: false, error: "Clé IndexNow refusée : le fichier de clé n'est pas accessible à la racine du site.", createdAt: at(today, -2, 9, 40) },
    ],
  });
  return { botRows: botRows.length, referralRows: referralRows.length, vitalRows: vitalRows.length, indexNow: 3 };
}


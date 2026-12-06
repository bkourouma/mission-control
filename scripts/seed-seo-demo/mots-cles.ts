/**
 * Mots-clés et positions du site riche : 25 mots-clés suivis, 12 semaines de relevés mobile et ordinateur au format réel
 * (`SeoRankCheck` : top 100 compact `[[rang, domaine, url?], …]` avec l'URL pour le top 10, éléments de la page de résultats,
 * éléments occupés par le site, détenteurs), métriques (`SeoKeywordMetric`), une liste, une stratégie de contenu, questions
 * « Autres questions posées », annotations des courbes.
 *
 * Les positions suivent celles de Search Console (même catalogue) : la page en tête des requêtes cannibalisées alterne chaque
 * semaine, les pages en déclin descendent, la page améliorée monte après l'action mesurée.
 *
 * `SeoKeywordMetric` est un CACHE GLOBAL (sans site) : une ligne n'est créée que si aucune n'existe pour (requête, lieu, langue),
 * et elle porte un marqueur d'horodatage (`collectedAt` à 7 s 777 ms) pour que `--clear` ne retire que les siennes.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { difficultyLevel, type ContentStrategyResult, type KeywordOverview } from "@/lib/seo/keywords-research/types";
import type { FeatureHolders, RankResult, SerpFeature } from "@/lib/seo/rank-types";
import {
  BOOST_APPLIED_DAYS_AGO,
  BOOSTED_PAGE,
  COMPETITORS,
  DEMO,
  KEYWORDS,
  LANGUAGE,
  LOCATION_ABIDJAN,
  LOCATION_CI,
  PAA,
  QUERIES,
  SERP_FILLERS,
  slugify,
  urlOf,
  type KeywordDef,
} from "./catalogue";
import { weekParity } from "./search-console";
import { addDays, at, clamp, daysBetween, mondayOf, rngFor, round, type Rng } from "./outils";

export const RANK_WEEKS = 12;

/** Marqueur des métriques créées par le jeu de démonstration : secondes = 7, millisecondes = 777. */
export const isDemoMetricStamp = (d: Date): boolean => d.getUTCSeconds() === 7 && d.getUTCMilliseconds() === 777;
const metricStamp = (today: string): Date => new Date(at(today, -2, 4, 0).getTime() + 7_777);

const locationOf = (k: KeywordDef): number => (k.city ? LOCATION_ABIDJAN : LOCATION_CI);

/** Lundis des relevés, du plus ancien au plus récent (la semaine en cours n'est relevée qu'à partir du lendemain du lundi). */
export function rankWeeks(today: string): string[] {
  const last = mondayOf(addDays(today, -1));
  return Array.from({ length: RANK_WEEKS }, (_, i) => addDays(last, -7 * (RANK_WEEKS - 1 - i)));
}

// ─────────────────────────────────────────────────────────────
// Position d'un mot-clé une semaine donnée
// ─────────────────────────────────────────────────────────────

function basePosition(k: KeywordDef, week: string, today: string): { position: number | null; path: string | null } {
  const age = daysBetween(week, today);
  const q = QUERIES.find((x) => x.query === k.query);
  if (!q) {
    if (k.position === undefined || k.position === null) return { position: null, path: null };
    return { position: k.position + (age / 84) * 4, path: k.page };
  }
  let position = q.position + (age / 486) * (q.brand ? 0.2 : 3);
  if (q.declining && age <= 90) position += 3.5 * (1 - age / 90);
  if (q.sinceDaysAgo !== undefined) position = age > q.sinceDaysAgo ? 0 : q.position + (18 - q.position) * (age / q.sinceDaysAgo);
  let path = q.pages[0]!;
  if (q.pages.length === 2) {
    const leader = weekParity(week);
    path = q.pages[leader]!;
  }
  if (path === BOOSTED_PAGE && age < BOOST_APPLIED_DAYS_AGO) position -= 1.6;
  if (position <= 0) return { position: null, path: null };
  return { position, path };
}

function featuresOf(k: KeywordDef): { features: SerpFeature[]; own: SerpFeature[] } {
  const f = new Set<SerpFeature>();
  const own = new Set<SerpFeature>();
  if (k.tags.includes("marque")) {
    f.add("knowledge_graph");
    own.add("knowledge_graph");
  }
  if (k.intent === "informational") {
    f.add("ai_overview");
    f.add("featured_snippet");
  }
  if (PAA[k.query]) f.add("people_also_ask");
  if (k.city || k.query.includes("agence")) f.add("local_pack");
  if (k.query.includes("villa") || k.query.includes("appartement")) f.add("images");
  if (k.query === "acd c'est quoi" || k.query === "investir immobilier abidjan") f.add("video");
  if (k.query === "prix loyer abidjan") own.add("featured_snippet");
  if (k.query === "acd c'est quoi") own.add("ai_overview");
  if (k.query === "agence immobilière" && k.city) own.add("local_pack");
  return { features: [...f], own: [...own].filter((x) => f.has(x)) };
}

const THIRD_HOLDERS: Record<SerpFeature, readonly string[]> = {
  ai_overview: ["wikipedia.org", "guide-abidjan.example", "notaires-ci.example"],
  featured_snippet: ["guide-abidjan.example", "lemonde-afrique.example"],
  local_pack: ["facebook.com", "annonces-ci.example", "agence-lagune.example"],
  people_also_ask: ["forum-immo.example", "wikipedia.org", "ivoire-actu.example"],
  knowledge_graph: ["wikipedia.org", "linkedin.com"],
  images: ["pinterest.com", "jumia-house.example"],
  video: ["youtube.com"],
};

function holdersOf(rng: Rng, features: SerpFeature[], own: SerpFeature[], ranked: boolean): FeatureHolders {
  const out: FeatureHolders = {};
  for (const feature of features) {
    const list: string[] = [];
    if (own.includes(feature) && ranked) list.push(DEMO.richDomain);
    for (const c of COMPETITORS) if (rng.chance(0.3)) list.push(c.domain);
    for (const t of THIRD_HOLDERS[feature]) if (rng.chance(0.6)) list.push(t);
    if (list.length === 0) list.push(THIRD_HOLDERS[feature][0]!);
    out[feature] = list;
  }
  return out;
}

/** Top 100 compact : le site à sa position, les concurrents suivis, des sites tiers ailleurs ; URL gardée pour le top 10. */
function resultsOf(rng: Rng, k: KeywordDef, position: number | null, ownUrl: string | null, competitorPositions: (number | null)[]): RankResult[] {
  const slots = new Map<number, string>();
  if (position !== null && position <= 100) slots.set(position, DEMO.richDomain);
  competitorPositions.forEach((p, i) => {
    if (p === null) return;
    let rank = p;
    while (slots.has(rank) && rank < 100) rank++;
    if (!slots.has(rank)) slots.set(rank, COMPETITORS[i]!.domain);
  });
  const slugQ = slugify(k.query);
  const out: RankResult[] = [];
  let filler = Math.floor(rng.next() * SERP_FILLERS.length);
  for (let rank = 1; rank <= 100; rank++) {
    let domain = slots.get(rank);
    if (!domain) domain = rank <= 20 ? SERP_FILLERS[filler++ % SERP_FILLERS.length]! : `site-${slugQ.slice(0, 12)}-${rank}.example`;
    if (rank <= 10) out.push([rank, domain, domain === DEMO.richDomain && ownUrl ? ownUrl : `https://${domain}/${slugQ}`]);
    else out.push([rank, domain]);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Écriture
// ─────────────────────────────────────────────────────────────

export interface KeywordSeedResult {
  keywordIds: Map<string, string>;
  keywords: number;
  checks: number;
  metricsCreated: number;
  paa: number;
}

export async function seedKeywords(prisma: PrismaClient, siteId: string, today: string): Promise<KeywordSeedResult> {
  const keywordIds = new Map<string, string>();
  for (const [i, k] of KEYWORDS.entries()) {
    const row = await prisma.seoKeyword.create({
      data: {
        siteId, // pas d'Umami : la clé historique est l'identifiant du site (comme site-keywords.ts)
        seoSiteId: siteId,
        siteDomain: DEMO.richDomain,
        query: k.query,
        status: "TRACKED",
        reason: i < 3 ? "Mot-clé stratégique de l'agence." : null,
        page: k.page ? urlOf(k.page) : null,
        tags: JSON.stringify(k.tags),
        locationCode: k.city ? LOCATION_ABIDJAN : null,
        placeKey: k.city ? LOCATION_ABIDJAN : 0, // clé de lieu de l'unicité (0 = lieu du site), voir keyword-place-key.ts
        locationLabel: k.city ? "Abidjan" : null,
        languageCode: k.city ? LANGUAGE : null,
        source: i % 5 === 0 ? "gsc" : i % 7 === 3 ? "csv" : "manual",
        createdAt: at(today, -95 + i, 10),
      },
    });
    keywordIds.set(k.query, row.id);
  }

  // Relevés hebdomadaires (mobile + ordinateur).
  const weeks = rankWeeks(today);
  const checks: Prisma.SeoRankCheckCreateManyInput[] = [];
  for (const k of KEYWORDS) {
    const rng = rngFor(`rank:${k.query}`);
    const { features, own } = featuresOf(k);
    const competitorBase = COMPETITORS.map((_, i) => (rng.chance(0.15 * i) ? null : 2 + i * 4 + rng.int(0, 6)));
    for (const week of weeks) {
      const base = basePosition(k, week, today);
      const mobile = k.tags.includes("marque") ? 1 : base.position === null ? null : clamp(Math.round(base.position + rng.range(-1.5, 1.5)), 1, 100);
      // Concurrent passé devant à la dernière semaine sur « location appartement abidjan » (alerte competitor_ahead).
      const competitorPositions = competitorBase.map((p, i) => (p === null ? null : clamp(p + rng.int(-2, 2) - (i === 0 && week === weeks.at(-1) && k.query === "location appartement abidjan" ? 6 : 0), 1, 60)));
      for (const device of ["mobile", "desktop"] as const) {
        const position = mobile === null ? null : device === "mobile" ? mobile : clamp(mobile + rng.int(-1, 1), 1, 100);
        const url = position === null || !base.path ? null : urlOf(base.path);
        const featureSet = device === "mobile" ? features : features.filter((f) => f !== "local_pack" || k.city);
        const ownSet = own.filter((f) => featureSet.includes(f) && position !== null);
        checks.push({
          siteId,
          keywordId: keywordIds.get(k.query)!,
          device,
          locationCode: locationOf(k),
          languageCode: LANGUAGE,
          weekStart: week,
          checkedAt: at(week, 0, 5, device === "mobile" ? 12 : 14),
          position,
          url,
          features: JSON.stringify(featureSet),
          ownFeatures: JSON.stringify(ownSet),
          featureHolders: JSON.stringify(holdersOf(rng, featureSet, ownSet, position !== null)),
          source: "dataforseo",
          taskId: `demo-${week}-${device}-${keywordIds.get(k.query)!.slice(-6)}`,
          results: JSON.stringify(resultsOf(rng, k, position, url, competitorPositions)),
        });
      }
    }
  }
  await prisma.seoRankCheck.createMany({ data: checks });

  // Métriques (cache global) : seulement si absentes, avec le marqueur d'horodatage.
  const stamp = metricStamp(today);
  let metricsCreated = 0;
  for (const k of KEYWORDS) {
    if (k.noVolume === "absent") continue;
    const rng = rngFor(`metric:${k.query}`);
    const key = { query: k.query, locationCode: locationOf(k), languageCode: LANGUAGE };
    const existing = await prisma.seoKeywordMetric.findUnique({ where: { query_locationCode_languageCode: key }, select: { id: true } });
    if (existing) continue;
    const volume = k.noVolume === "null" ? null : (k.volume ?? null);
    const base = volume ?? 200;
    await prisma.seoKeywordMetric.create({
      data: {
        ...key,
        volume,
        difficulty: k.difficulty ?? null,
        intent: k.intent ?? null,
        cpc: volume === null ? null : round(rng.range(0.08, 0.9), 2),
        competition: round(rng.range(0.1, 0.8), 2),
        trend: JSON.stringify(volume === null ? [] : Array.from({ length: 12 }, (_, m) => Math.round(base * (0.8 + 0.25 * Math.sin((m / 12) * Math.PI * 2)) * rng.noise(0.08)))),
        collectedAt: stamp,
      },
    });
    metricsCreated++;
  }

  // Liste enregistrée et stratégie de contenu.
  const listKeywords = KEYWORDS.filter((k) => k.tags.includes("location"));
  await prisma.seoKeywordList.create({
    data: {
      siteId,
      name: "Location à Abidjan",
      tags: JSON.stringify(["location", "2026"]),
      createdAt: at(today, -40, 11),
      items: {
        create: listKeywords.map((k) => {
          const rng = rngFor(`list:${k.query}`);
          const overview: KeywordOverview = {
            query: k.query,
            locationCode: locationOf(k),
            languageCode: LANGUAGE,
            volume: k.noVolume ? null : (k.volume ?? null),
            globalVolume: k.noVolume ? null : Math.round((k.volume ?? 0) * 1.4),
            trend: k.noVolume ? [] : Array.from({ length: 12 }, () => Math.round((k.volume ?? 100) * rng.noise(0.2))),
            difficulty: k.difficulty ?? null,
            difficultyLevel: difficultyLevel(k.difficulty ?? null),
            intent: k.intent ?? null,
            cpc: round(rng.range(0.1, 0.8), 2),
            competition: round(rng.range(0.2, 0.7), 2),
            serpFeatures: featuresOf(k).features,
            trafficPotential: k.volume ? Math.round(k.volume * 1.8) : null,
            parentTopic: "location appartement abidjan",
            collectedAt: at(today, -40, 11).toISOString(),
          };
          return {
            keyword: k.query,
            locationCode: locationOf(k),
            locationLabel: k.city ? "Abidjan" : "Côte d'Ivoire",
            languageCode: LANGUAGE,
            data: JSON.stringify(overview),
            dataAt: at(today, -40, 11),
            tags: JSON.stringify(k.tags.filter((t) => t !== "prioritaire")),
          };
        }),
      },
    },
  });

  const strategy: ContentStrategyResult = {
    seeds: ["location appartement abidjan", "terrain à vendre abidjan"],
    topics: [
      {
        id: "location-appartement",
        label: "Location d'appartements",
        keywords: [
          { keyword: "location appartement abidjan", volume: 4400, difficulty: 47 },
          { keyword: "appartement à louer cocody", volume: 1900, difficulty: 34 },
          { keyword: "appartement meublé abidjan", volume: 1600, difficulty: 38 },
          { keyword: "studio à louer yopougon", volume: 1000, difficulty: 22 },
        ],
        pillar: { keyword: "location appartement abidjan", volume: 4400, difficulty: 47, sharedUrls: ["https://abidjan-habitat.example/location", "https://jumia-house.example/abidjan/appartements"] },
        subpages: [
          { keyword: "appartement à louer cocody", volume: 1900, difficulty: 34 },
          { keyword: "appartement meublé abidjan", volume: 1600, difficulty: 38 },
          { keyword: "studio à louer yopougon", volume: 1000, difficulty: 22 },
        ],
      },
      {
        id: "terrains",
        label: "Achat de terrains",
        keywords: [
          { keyword: "terrain à vendre abidjan", volume: 2400, difficulty: 49 },
          { keyword: "terrain à vendre bingerville", volume: 880, difficulty: 29 },
          { keyword: "acd c'est quoi", volume: 1300, difficulty: 15 },
        ],
        pillar: { keyword: "terrain à vendre abidjan", volume: 2400, difficulty: 49, sharedUrls: ["https://ivoire-logement.example/terrains"] },
        subpages: [
          { keyword: "terrain à vendre bingerville", volume: 880, difficulty: 29 },
          { keyword: "acd c'est quoi", volume: 1300, difficulty: 15 },
        ],
      },
    ],
    unassigned: [{ keyword: "programme immobilier neuf abidjan", volume: 390, difficulty: 36 }],
    similarity: 3,
    generatedAt: at(today, -21, 15).toISOString(),
  };
  await prisma.seoContentStrategy.create({
    data: { siteId, seeds: JSON.stringify(strategy.seeds), locationCode: LOCATION_CI, languageCode: LANGUAGE, status: "DONE", result: JSON.stringify(strategy), costUsd: 0.42, createdAt: at(today, -21, 14, 58), completedAt: at(today, -21, 15) },
  });

  // « Autres questions posées » relevées sur les pages de résultats.
  let paa = 0;
  for (const [query, questions] of Object.entries(PAA)) {
    const k = KEYWORDS.find((x) => x.query === query);
    if (!k) continue;
    for (const [i, question] of questions.entries()) {
      const firstWeeksAgo = Math.min(RANK_WEEKS - 1, 3 + i * 2 + (query.length % 4));
      await prisma.seoPaaQuestion.create({
        data: {
          siteId,
          keywordId: keywordIds.get(query) ?? null,
          keyword: query,
          question,
          locationCode: locationOf(k),
          languageCode: LANGUAGE,
          firstSeenAt: at(weeks.at(-1 - firstWeeksAgo)!, 0, 5, 12),
          lastSeenAt: at(weeks.at(i === questions.length - 1 && i > 1 ? -3 : -1)!, 0, 5, 12),
          seenCount: firstWeeksAgo + 1 - (i === questions.length - 1 && i > 1 ? 2 : 0),
        },
      });
      paa++;
    }
  }

  // Annotations des courbes : mise en ligne, mise à jour Google saisie à la main, contenus, note libre (la panne).
  await prisma.seoChartAnnotation.createMany({
    data: [
      { siteId, date: addDays(today, -45), type: "deploy", label: "Nouvelle fiche annonce en ligne", url: urlOf("/annonces/ref-1001"), source: "manual", createdAt: at(today, -45, 16) },
      { siteId, date: addDays(today, -30), type: "google_update", label: "Mise à jour principale de Google", url: "https://status.search.google.com/", source: "manual", createdAt: at(today, -29, 9) },
      { siteId, date: addDays(today, -60), type: "content", label: "Publication : appartement meublé", url: urlOf("/blog/louer-appartement-meuble-abidjan"), source: "manual", createdAt: at(today, -60, 11) },
      { siteId, date: addDays(today, -BOOST_APPLIED_DAYS_AGO), type: "content", label: "Guide des loyers mis à jour", url: urlOf(BOOSTED_PAGE), source: "autopilot", createdAt: at(today, -BOOST_APPLIED_DAYS_AGO, 15) },
      { siteId, date: addDays(today, -4), type: "manual", label: "Panne de l'hébergeur (6 h)", url: null, source: "manual", createdAt: at(today, -3, 8) },
    ],
  });

  return { keywordIds, keywords: KEYWORDS.length, checks: checks.length, metricsCreated, paa };
}

/** Retire les métriques créées par la démonstration (marqueur d'horodatage) pour les requêtes du catalogue. */
export async function clearDemoMetrics(prisma: PrismaClient): Promise<number> {
  const rows = await prisma.seoKeywordMetric.findMany({
    where: { OR: KEYWORDS.map((k) => ({ query: k.query, locationCode: locationOf(k), languageCode: LANGUAGE })) },
    select: { id: true, collectedAt: true },
  });
  const ids = rows.filter((r) => isDemoMetricStamp(r.collectedAt)).map((r) => r.id);
  if (ids.length === 0) return 0;
  return (await prisma.seoKeywordMetric.deleteMany({ where: { id: { in: ids } } })).count;
}

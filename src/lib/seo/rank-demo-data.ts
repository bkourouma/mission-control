/**
 * Jeu de données factice et déterministe des écrans Positions (F4), pour les tests et la vérification visuelle.
 * PUR : aucun import de Prisma ni de Node ; même graine = mêmes lignes, octet pour octet.
 *
 * FORMAT (`buildDemoRankData` renvoie des lignes prêtes à insérer avec Prisma, les champs JSON sont déjà du TEXTE) :
 * - `keywords`  → `SeoKeyword` : `id` fourni (ex. « demo-kw-001 »), `query`, `status` = "TRACKED", `page` (page cible ou null),
 *                 `tags` (JSON), `locationCode`, `locationLabel`, `languageCode`, `source`.
 *                 Le script d'insertion ajoute `siteId`, `siteDomain` et `seoSiteId` (propres au site créé) ;
 * - `checks`    → `SeoRankCheck` : `keywordId` (= `keywords[].id`), `device` ("mobile" | "desktop"), `locationCode`, `languageCode`,
 *                 `weekStart` (lundi), `position` (null = non classé), `url`, `features` / `ownFeatures` / `featureHolders` (JSON), `source`,
 *                 `results` (JSON compact `[[rang, domaine, url?], …]`, top 20, UNIQUEMENT pour les deux dernières semaines ;
 *                 « [] » ailleurs ; `featureHolders` = { élément: [domaines occupants] } seulement pour les
 *                 `DEMO_HOLDER_WEEKS` dernières semaines, « {} » avant : relevés d'avant l'enregistrement des occupants). Le script d'insertion ajoute `siteId` ;
 * - `metrics`   → `SeoKeywordMetric` : `query`, `locationCode`, `languageCode`, `volume` (null = inconnu), `difficulty`, `intent`,
 *                 `cpc`, `competition`, `trend` (JSON). Quelques mots-clés n'ont AUCUNE ligne (métriques absentes) ;
 * - `competitors` → `SiteCompetitor` : `domain`, `name` (concurrent-a.com, concurrent-b.com, concurrent-c.com). Ajouter `siteId`.
 * - `weeks` : les lundis couverts, croissant ; `site` : domaine, pays et langue conseillés pour le `Site`.
 *
 * Contenu : mots-clés avec étiquettes, page cible (certaines différentes de la page classée, certaines vides, certaines relatives),
 * volumes (quelques-uns inconnus ou nuls), positions en marche aléatoire sur mobile ET ordinateur avec quelques non classés,
 * des mots-clés qui entrent ou sortent du top 100, des cas de cannibalisation (l'URL classée change), des éléments de page
 * de résultats présents ou occupés par le site.
 */
import { COUNTRY_LOCATION_CODES } from "@/lib/dataforseo/locations";
import { SERP_FEATURES, type RankDevice, type RankResult, type SerpFeature } from "@/lib/seo/rank-types";

export interface DemoKeywordRow {
  id: string;
  query: string;
  status: "TRACKED";
  page: string | null;
  tags: string;
  locationCode: number;
  locationLabel: string | null;
  languageCode: string;
  source: string;
}

export interface DemoCheckRow {
  keywordId: string;
  device: RankDevice;
  locationCode: number;
  languageCode: string;
  weekStart: string;
  position: number | null;
  url: string | null;
  features: string;
  ownFeatures: string;
  featureHolders: string;
  source: string;
  results: string;
}

export interface DemoMetricRow {
  query: string;
  locationCode: number;
  languageCode: string;
  volume: number | null;
  difficulty: number | null;
  intent: string | null;
  cpc: number | null;
  competition: number | null;
  trend: string;
}

export interface DemoCompetitorRow {
  domain: string;
  name: string;
}

export interface DemoRankData {
  site: { domain: string; country: string; language: string; locationCode: number };
  keywords: DemoKeywordRow[];
  checks: DemoCheckRow[];
  metrics: DemoMetricRow[];
  competitors: DemoCompetitorRow[];
  weeks: string[];
}

export interface DemoRankOptions {
  /** Nombre de mots-clés (défaut 60). */
  keywordCount?: number;
  /** Nombre de semaines de relevés (défaut 14). */
  weeks?: number;
  /** Lundi de la dernière semaine (défaut 2026-10-19). */
  lastWeek?: string;
  /** Graine du générateur pseudo-aléatoire (défaut 42). */
  seed?: number;
  /** Domaine du site (défaut « exemple.com »). */
  domain?: string;
  /** Code de lieu DataForSEO (défaut 2384, Côte d'Ivoire) ; code pays ISO du site : voir `COUNTRY_LOCATION_CODES`. */
  locationCode?: number;
}

/** Concurrents fixes du jeu de démonstration. */
export const DEMO_COMPETITOR_DOMAINS = ["concurrent-a.com", "concurrent-b.com", "concurrent-c.com"] as const;

/** Nombre de dernières semaines pour lesquelles les occupants des éléments sont enregistrés ; avant : « {} » (relevés anciens). */
export const DEMO_HOLDER_WEEKS = 6;

/** Tiers fréquemment présents dans les éléments de la page de résultats. */
const THIRD_PARTY_HOLDERS: Record<SerpFeature, readonly string[]> = {
  ai_overview: ["wikipedia.org", "service-public.fr", "lemonde.fr"],
  featured_snippet: ["wikipedia.org", "service-public.fr", "commentcamarche.net"],
  local_pack: ["pagesjaunes.fr", "facebook.com", "annuaire-local.net"],
  people_also_ask: ["wikipedia.org", "commentcamarche.net", "lemonde.fr"],
  knowledge_graph: ["wikipedia.org", "linkedin.com"],
  images: ["pinterest.com", "unsplash.com", "wikipedia.org"],
  video: ["youtube.com", "dailymotion.com", "facebook.com"],
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const THEMES = ["assurance", "crédit", "immobilier", "voyage", "santé", "école", "formation", "énergie", "transport", "banque", "avocat", "comptable"];
const MODIFIERS = ["prix", "avis", "comparatif", "meilleur", "pas cher", "près de moi", "en ligne", "devis", "guide", "tarif", "agence", "contact"];
const TAG_POOL = ["marque", "produit", "blog", "local", "prioritaire", "concurrence"];
const INTENTS = ["informational", "navigational", "commercial", "transactional"] as const;
const PAGES = ["/", "/tarifs", "/services/assurance", "/services/credit", "/blog/guide-complet", "/blog/comparatif", "/contact", "/agences", "/faq", "/a-propos"];

const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * Occupants d'un relevé : cohérents avec `featureSet` / `ownSet` (le site y figure si et seulement si l'élément est dans `ownSet`),
 * concurrents et tiers tirés dans un générateur DÉDIÉ (le flux principal reste inchangé). Un élément sur dix (hors éléments du site)
 * reste « sans occupant identifié » : présent, sans entrée.
 */
function buildDemoHolders(rand: () => number, domain: string, featureSet: readonly SerpFeature[], ownSet: readonly SerpFeature[]): Partial<Record<SerpFeature, string[]>> {
  const out: Partial<Record<SerpFeature, string[]>> = {};
  for (const feature of featureSet) {
    const own = ownSet.includes(feature);
    if (!own && rand() < 0.1) continue; // occupant non identifié
    const holders: string[] = [];
    for (const competitor of DEMO_COMPETITOR_DOMAINS) if (rand() < 0.35) holders.push(competitor);
    for (const third of THIRD_PARTY_HOLDERS[feature]) if (rand() < 0.5) holders.push(third);
    if (own) holders.splice(Math.floor(rand() * (holders.length + 1)), 0, domain);
    if (holders.length === 0) holders.push(THIRD_PARTY_HOLDERS[feature][0]!);
    out[feature] = holders;
  }
  return out;
}

export function buildDemoRankData(options: DemoRankOptions = {}): DemoRankData {
  const keywordCount = options.keywordCount ?? 60;
  const weekCount = options.weeks ?? 14;
  const lastWeek = options.lastWeek ?? "2026-10-19";
  const domain = options.domain ?? "exemple.com";
  const locationCode = options.locationCode ?? 2384;
  const language = "fr";
  const rand = mulberry32(options.seed ?? 42);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const weeks = Array.from({ length: weekCount }, (_, i) => addDays(lastWeek, -7 * (weekCount - 1 - i)));
  const country = Object.entries(COUNTRY_LOCATION_CODES).find(([, code]) => code === locationCode)?.[0] ?? "ci";

  const keywords: DemoKeywordRow[] = [];
  const metrics: DemoMetricRow[] = [];
  const checks: DemoCheckRow[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < keywordCount; i++) {
    let query = `${THEMES[i % THEMES.length]} ${MODIFIERS[Math.floor(i / THEMES.length) % MODIFIERS.length]}`;
    if (seen.has(query)) query = `${query} ${i}`;
    seen.add(query);

    const id = `demo-kw-${String(i + 1).padStart(3, "0")}`;
    const tagCount = Math.floor(rand() * 3);
    const tags = [...new Set(Array.from({ length: tagCount }, () => pick(TAG_POOL)))];
    const pages = [PAGES[i % PAGES.length], PAGES[(i + 3) % PAGES.length]];
    const noTarget = i % 5 === 0;
    const wrongTarget = i % 4 === 1;
    const relativeTarget = i % 3 === 0;
    const rankedPath = pages[0];
    const targetPath = wrongTarget ? PAGES[(i + 5) % PAGES.length] : rankedPath;
    // Les adresses classées varient de forme (www, majuscules, barre finale) pour exercer la normalisation.
    const formOf = (path: string): string => {
      const form = i % 7;
      if (form === 3) return `https://${domain}${path === "/" ? "/" : `${path}/`}`;
      if (form === 5) return `https://WWW.${domain}${path}#haut`;
      return `https://${domain}${path}`;
    };
    keywords.push({
      id,
      query,
      status: "TRACKED",
      page: noTarget ? null : relativeTarget ? targetPath : `https://${domain}${targetPath}`,
      tags: JSON.stringify(tags),
      locationCode,
      locationLabel: i % 2 === 0 ? "Côte d'Ivoire" : null,
      languageCode: language,
      source: i % 6 === 0 ? "csv" : i % 6 === 1 ? "gsc" : "manual",
    });

    // Métriques : quelques volumes inconnus (pas de ligne ou volume null) et nuls.
    const base = Math.round(10 ** (1.7 + rand() * 2.6));
    if (i % 13 === 7) {
      // aucune ligne de métrique
    } else {
      const unknown = i % 9 === 4;
      metrics.push({
        query,
        locationCode,
        languageCode: language,
        volume: unknown ? null : i % 23 === 5 ? 0 : base,
        difficulty: unknown ? null : Math.round(rand() * 90),
        intent: pick(INTENTS),
        cpc: unknown ? null : Math.round(rand() * 300) / 100,
        competition: Math.round(rand() * 100) / 100,
        trend: JSON.stringify(Array.from({ length: 12 }, () => Math.round(base * (0.7 + rand() * 0.6)))),
      });
    }

    // Positions : marche aléatoire (mobile), l'ordinateur suit avec un décalage.
    const neverRanked = i % 12 === 11;
    const enters = i % 15 === 0 && !neverRanked; // non classé jusqu'à l'avant-dernière semaine : entre à la dernière
    const entersEarlier = i % 15 === 7; // non classé la première moitié de l'historique
    const leaves = i % 17 === 1; // classé, puis non classé à la dernière semaine
    const cannibal = i % 11 === 2;
    const features = SERP_FEATURES.filter(() => rand() < 0.25);
    const own = features.filter(() => rand() < 0.3);
    let pos = 3 + Math.floor(rand() * 60);

    weeks.forEach((week, w) => {
      pos = clamp(Math.round(pos + (rand() - 0.5) * 12), 1, 99);
      let mobile: number | null = pos;
      if (neverRanked) mobile = null;
      else if (enters && w < weekCount - 1) mobile = null;
      else if (entersEarlier && w < weekCount / 2) mobile = null;
      else if (leaves && w >= weekCount - 1) mobile = null;
      else if (rand() < 0.04) mobile = null;

      // Cannibalisation : l'URL classée change deux semaines avant la fin (visible sur les périodes de 28 jours et plus).
      const path = cannibal && w < weekCount - 2 ? pages[1] : rankedPath;
      const withResults = w >= weekCount - 2;
      for (const device of ["mobile", "desktop"] as const) {
        const position = device === "mobile" ? mobile : mobile === null ? null : clamp(mobile + Math.round((rand() - 0.4) * 6), 1, 100);
        const featureSet: SerpFeature[] = device === "mobile" ? features : features.filter(() => rand() < 0.8);
        const ownSet = own.filter((f) => featureSet.includes(f) && position !== null);
        // Générateur dédié par relevé : ajouter les occupants ne décale aucune autre valeur du jeu.
        const holders =
          w >= weekCount - DEMO_HOLDER_WEEKS
            ? buildDemoHolders(mulberry32(((options.seed ?? 42) * 1_000_003 + i * 1009 + w * 17 + (device === "mobile" ? 1 : 2)) >>> 0), domain, featureSet, ownSet)
            : {};
        checks.push({
          keywordId: id,
          device,
          locationCode,
          languageCode: language,
          weekStart: week,
          position,
          url: position === null ? null : formOf(path),
          features: JSON.stringify(featureSet),
          ownFeatures: JSON.stringify(ownSet),
          featureHolders: JSON.stringify(holders),
          source: "dataforseo",
          results: withResults ? JSON.stringify(buildResults(rand, domain, position, formOf(path))) : "[]",
        });
      }
    });
  }

  return {
    site: { domain, country, language, locationCode },
    keywords,
    checks,
    metrics,
    competitors: DEMO_COMPETITOR_DOMAINS.map((d, i) => ({ domain: d, name: `Concurrent ${"ABC"[i]}` })),
    weeks,
  };
}

/** Top 20 compact : le site à sa position (s'il y est), les trois concurrents à des rangs distincts, le reste rempli de sites tiers. */
function buildResults(rand: () => number, domain: string, position: number | null, ownUrl: string): RankResult[] {
  const slots = new Map<number, string>();
  if (position !== null && position <= 20) slots.set(position, domain);
  for (const competitor of DEMO_COMPETITOR_DOMAINS) {
    if (rand() < 0.2) continue; // parfois absent du top 20
    for (let tries = 0; tries < 30; tries++) {
      const rank = 1 + Math.floor(rand() * 20);
      if (!slots.has(rank)) {
        slots.set(rank, competitor);
        break;
      }
    }
  }
  const out: RankResult[] = [];
  for (let rank = 1; rank <= 20; rank++) {
    const d = slots.get(rank) ?? `site-tiers-${rank}.com`;
    const url = rank <= 10 ? (d === domain ? ownUrl : `https://${d}/page-${rank}`) : undefined;
    out.push(url ? [rank, d, url] : [rank, d]);
  }
  return out;
}

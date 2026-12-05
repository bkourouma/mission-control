/**
 * Concurrents et backlinks du site riche.
 *
 * - `SiteCompetitor` (3, avec l'état du sitemap), `SeoCompetitorSnapshot` (6 mois), `SeoCompetitorPage` (pages vues dans les
 *   sitemaps, dont quelques-unes apparues ces 30 derniers jours). L'historique du site lui-même (Concurrents › Historique) est la
 *   même table avec le domaine du site : 6 mois de hausse régulière, plus modestes que le premier concurrent mais en progression.
 * - Backlinks : deux relevés fabriqués au format DataForSEO (`SurveyData`), transformés par le VRAI codec
 *   (`buildSnapshotData`) et écrits par le VRAI magasin (`createBacklinksStore().saveSnapshot`) : résumé avec score de spam et
 *   liens cassés, domaines référents, liens (dont certains vers les pages en 404 de l'audit), ancres classées, historique.
 *   Le plus ancien sert aux « nouveaux et perdus ». Deux entrées de désaveu.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { buildAnchorContext } from "@/lib/seo/backlinks/anchors";
import { backlinksTarget } from "@/lib/seo/backlinks/cost";
import { createBacklinksStore } from "@/lib/seo/backlinks/store";
import { buildSnapshotData } from "@/lib/seo/backlinks/snapshot-codec";
import {
  BACKLINKS_CACHE_KINDS,
  BACKLINKS_CACHE_LANGUAGE_CODE,
  BACKLINKS_CACHE_LOCATION_CODE,
  SURVEY_LIMITS,
  type AnchorItem,
  type BacklinkItem,
  type HistoryPoint,
  type ReferringDomainItem,
  type SurveyData,
} from "@/lib/seo/backlinks/types";
import { COMPETITORS, DEMO, ERROR_PATHS, KEYWORDS, urlOf } from "./catalogue";
import { addDays, addMonths, at, rngFor, round } from "./outils";

// ─────────────────────────────────────────────────────────────
// Concurrents
// ─────────────────────────────────────────────────────────────

const COMPETITOR_PAGES: Record<string, string[]> = {
  "abidjan-habitat.example": [
    "/location",
    "/location/cocody",
    "/location/riviera",
    "/vente/villas",
    "/terrains/bingerville",
    "/guide/prix-immobilier-abidjan",
    "/guide/acheter-sans-risque",
    "/annonces/villa-duplex-riviera-golf",
    "/annonces/studio-meuble-plateau",
    "/annonces/terrain-titre-foncier-bingerville",
    "/blog/loyer-moyen-cocody-2026",
    "/blog/frais-de-notaire-cote-divoire",
  ],
  "ivoire-logement.example": [
    "/appartements",
    "/maisons",
    "/terrains",
    "/conseils/bail-habitation",
    "/conseils/caution-et-avance",
    "/annonces/appartement-marcory-zone-4",
    "/annonces/maison-yopougon-4-pieces",
    "/annonces/bureau-plateau-200m2",
    "/conseils/acd-ou-titre-foncier",
  ],
};

/** Pages apparues dans les sitemaps ces 30 derniers jours (veille « nouvelles pages »). */
const RECENT_PAGES = new Set(["/blog/loyer-moyen-cocody-2026", "/annonces/terrain-titre-foncier-bingerville", "/blog/frais-de-notaire-cote-divoire", "/conseils/acd-ou-titre-foncier"]);

/** Chiffres du mois courant pour le site lui-même (même nature que ceux des concurrents du catalogue). */
const SITE_HISTORY = { traffic: 4300, keywords: 310, authority: 21, referringDomains: 44 } as const;

export async function seedCompetitors(prisma: PrismaClient, siteId: string, today: string): Promise<{ competitors: number; snapshots: number; pages: number }> {
  const rng = rngFor("concurrents");
  for (const [i, c] of COMPETITORS.entries()) {
    await prisma.siteCompetitor.create({
      data: {
        siteId,
        domain: c.domain,
        name: c.name,
        createdAt: at(today, -120 + i, 10),
        sitemapUrl: c.sitemap ? `https://${c.domain}/sitemap.xml` : null,
        sitemapCheckedAt: at(today, -1, 4, 30 + i),
        sitemapStatus: c.sitemap ? "ok" : "not_found",
      },
    });
  }

  const currentMonth = today.slice(0, 7);
  const snapshots = [];
  for (const c of COMPETITORS) {
    for (let m = 5; m >= 0; m--) {
      const month = addMonths(currentMonth, -m);
      const factor = 1 - m * (c.domain === "abidjan-habitat.example" ? 0.06 : 0.025) + rng.range(-0.03, 0.03);
      const unknownAuthority = c.domain === "cocody-immo.example" && m === 5; // métrique inconnue à la capture : null, jamais 0
      snapshots.push({
        siteId,
        domain: c.domain,
        month,
        organicTraffic: round(c.traffic * factor),
        keywordsCount: Math.round(c.keywords * factor),
        top3: Math.round(c.keywords * factor * 0.06),
        top10: Math.round(c.keywords * factor * 0.21),
        authority: unknownAuthority ? null : Math.max(1, Math.round(c.authority - m * 0.5)),
        referringDomains: Math.round(c.referringDomains * (1 - m * 0.03)),
        capturedAt: at(`${month}-01`, m === 0 ? Math.min(2, Number(today.slice(8, 10)) - 1) : 2, 6),
      });
    }
  }
  // Ligne du site lui-même (domaine du site, comme l'écrit recordCompetitorSnapshot) : progresse d'environ 5 % par mois,
  // en accord avec la hausse de Search Console, le top 10 de ses positions et ses domaines référents (backlinks).
  const rngSite = rngFor("historique-site");
  for (let m = 5; m >= 0; m--) {
    const month = addMonths(currentMonth, -m);
    const factor = 1 - m * 0.05 + rngSite.range(-0.015, 0.015);
    snapshots.push({
      siteId,
      domain: DEMO.richDomain,
      month,
      organicTraffic: round(SITE_HISTORY.traffic * factor),
      keywordsCount: Math.round(SITE_HISTORY.keywords * factor),
      top3: Math.round(SITE_HISTORY.keywords * factor * 0.05),
      top10: Math.round(SITE_HISTORY.keywords * factor * 0.18),
      authority: Math.max(1, Math.round(SITE_HISTORY.authority - m * 0.6)),
      referringDomains: Math.round(SITE_HISTORY.referringDomains * (1 - m * 0.04)),
      capturedAt: at(`${month}-01`, m === 0 ? Math.min(2, Number(today.slice(8, 10)) - 1) : 2, 7),
    });
  }
  await prisma.seoCompetitorSnapshot.createMany({ data: snapshots });

  const pages = [];
  for (const [domain, paths] of Object.entries(COMPETITOR_PAGES)) {
    for (const [i, path] of paths.entries()) {
      const recent = RECENT_PAGES.has(path);
      const firstSeen = recent ? at(today, -(3 + ((i * 7) % 25)), 4, 30) : at(today, -(95 + i * 3), 4, 30);
      pages.push({
        siteId,
        domain,
        url: `https://${domain}${path}`,
        title: i % 4 === 3 ? null : `${path.split("/").pop()!.replace(/-/g, " ")} | ${COMPETITORS.find((c) => c.domain === domain)!.name}`,
        firstSeenAt: firstSeen,
        lastSeenAt: at(today, -1, 4, 30),
      });
    }
  }
  await prisma.seoCompetitorPage.createMany({ data: pages });
  return { competitors: COMPETITORS.length, snapshots: snapshots.length, pages: pages.length };
}

// ─────────────────────────────────────────────────────────────
// Backlinks
// ─────────────────────────────────────────────────────────────

interface SourceDomain {
  domain: string;
  rank: number;
  country: string | null;
  firstSeenDaysAgo: number;
  links: number;
  spam: number;
  /** Absent du relevé le plus récent (domaine perdu). */
  lost?: boolean;
  /** Absent du relevé ancien (domaine nouveau). */
  fresh?: boolean;
}

const SOURCE_DOMAINS: SourceDomain[] = [
  { domain: "guide-abidjan.example", rank: 310, country: "CI", firstSeenDaysAgo: 420, links: 6, spam: 2 },
  { domain: "ivoire-actu.example", rank: 280, country: "CI", firstSeenDaysAgo: 300, links: 3, spam: 4 },
  { domain: "lemonde-afrique.example", rank: 520, country: "FR", firstSeenDaysAgo: 210, links: 1, spam: 1 },
  { domain: "annuaire-ci.example", rank: 95, country: "CI", firstSeenDaysAgo: 500, links: 4, spam: 34 },
  { domain: "forum-immo.example", rank: 140, country: "CI", firstSeenDaysAgo: 160, links: 5, spam: 9 },
  { domain: "notaires-ci.example", rank: 230, country: "CI", firstSeenDaysAgo: 380, links: 2, spam: 3 },
  { domain: "expat-abidjan.example", rank: 260, country: "FR", firstSeenDaysAgo: 250, links: 3, spam: 5 },
  { domain: "banque-habitat.example", rank: 340, country: "CI", firstSeenDaysAgo: 90, links: 1, spam: 2 },
  { domain: "blog-deco-abidjan.example", rank: 120, country: "CI", firstSeenDaysAgo: 60, links: 2, spam: 7 },
  { domain: "senegal-immo.example", rank: 150, country: "SN", firstSeenDaysAgo: 140, links: 2, spam: 6 },
  { domain: "facebook.com", rank: 990, country: "US", firstSeenDaysAgo: 600, links: 4, spam: 1 },
  { domain: "linkedin.com", rank: 950, country: "US", firstSeenDaysAgo: 480, links: 2, spam: 1 },
  { domain: "pinterest.com", rank: 900, country: "US", firstSeenDaysAgo: 200, links: 3, spam: 3 },
  { domain: "annuaire-seo-gratuit.example", rank: 12, country: null, firstSeenDaysAgo: 45, links: 9, spam: 78 },
  { domain: "liens-pas-chers.example", rank: 8, country: null, firstSeenDaysAgo: 40, links: 6, spam: 85 },
  { domain: "cci-abidjan.example", rank: 410, country: "CI", firstSeenDaysAgo: 330, links: 1, spam: 1 },
  { domain: "maisons-ci.example", rank: 170, country: "CI", firstSeenDaysAgo: 120, links: 2, spam: 8 },
  { domain: "jumia-house.example", rank: 480, country: "CI", firstSeenDaysAgo: 700, links: 2, spam: 2 },
  { domain: "petites-annonces.example", rank: 110, country: "CI", firstSeenDaysAgo: 30, links: 3, spam: 15, fresh: true },
  { domain: "magazine-habitat.example", rank: 260, country: "CI", firstSeenDaysAgo: 20, links: 1, spam: 3, fresh: true },
  { domain: "universite-abidjan.example", rank: 380, country: "CI", firstSeenDaysAgo: 15, links: 1, spam: 1, fresh: true },
  { domain: "ancien-partenaire.example", rank: 130, country: "CI", firstSeenDaysAgo: 650, links: 2, spam: 6, lost: true },
  { domain: "blog-voyage-ci.example", rank: 160, country: "CI", firstSeenDaysAgo: 400, links: 1, spam: 4, lost: true },
  { domain: "agence-lagune.example", rank: 190, country: "CI", firstSeenDaysAgo: 260, links: 2, spam: 5 },
  { domain: "presse-eco.example", rank: 300, country: "CI", firstSeenDaysAgo: 75, links: 1, spam: 2 },
  { domain: "wiki-quartiers.example", rank: 220, country: "CI", firstSeenDaysAgo: 340, links: 2, spam: 3 },
];

const TARGETS = ["/", "/location", "/blog/prix-loyer-abidjan-2026", "/blog/acd-titre-foncier-explication", "/vente/terrain-bingerville", "/location/appartement-cocody", "/services/gestion-locative", "/blog/quartiers-ou-habiter-abidjan"];
const ANCHORS = ["Démo Immobilier", "demo-immobilier.example", "https://demo-immobilier.example/", "cliquez ici", "ce site", "prix des loyers à Abidjan", "appartement à louer cocody", "agence immobilière abidjan", "en savoir plus", "acd et titre foncier", "terrain à vendre bingerville", "location appartement abidjan"];

function surveyFor(today: string, daysAgo: number, recent: boolean): SurveyData {
  const rng = rngFor(`backlinks:${daysAgo}`);
  const collectedAt = at(today, -daysAgo, 14, 5).toISOString();
  const day = (n: number) => addDays(today, -n);
  const domains = SOURCE_DOMAINS.filter((d) => (recent ? !d.lost : !d.fresh));
  const links: BacklinkItem[] = [];
  for (const d of domains) {
    for (let i = 0; i < d.links; i++) {
      // Liens vers des pages en 404 de l'audit (liens cassés à récupérer) : deux domaines.
      const broken = (d.domain === "forum-immo.example" && i < 2) || (d.domain === "guide-abidjan.example" && i === 0);
      const target = broken ? ERROR_PATHS[i % ERROR_PATHS.length]! : TARGETS[(i + d.domain.length) % TARGETS.length]!;
      const anchor = d.spam > 50 ? "agence immobilière abidjan" : ANCHORS[(i * 5 + d.domain.length) % ANCHORS.length]!;
      links.push({
        urlFrom: `https://${d.domain}/${["articles", "annuaire", "page", "post"][i % 4]}/${100 + i * 7}`,
        urlTo: urlOf(target),
        domainFrom: d.domain,
        anchor: i === 1 && d.domain === "pinterest.com" ? null : anchor,
        dofollow: !(d.domain === "facebook.com" || d.domain === "linkedin.com" || d.domain === "pinterest.com" || i % 5 === 4),
        itemType: d.domain.endsWith(".com") ? "anchor" : i % 6 === 5 ? "image" : "anchor",
        firstSeen: day(d.firstSeenDaysAgo - i * 3),
        lastSeen: day(daysAgo + rng.int(0, 5)),
        isNew: d.fresh === true,
        isLost: false,
        domainFromRank: d.rank,
        pageFromRank: Math.round(d.rank * 0.6),
        domainFromCountry: d.country,
        spamScore: d.spam,
      });
    }
  }
  const referring: ReferringDomainItem[] = domains.map((d) => ({
    domain: d.domain,
    rank: d.rank,
    backlinks: d.links,
    referringPages: d.links,
    firstSeen: day(d.firstSeenDaysAgo),
    lostDate: null,
    country: d.country,
    spamScore: d.spam,
  }));
  const anchorCounts = new Map<string, { backlinks: number; domains: Set<string> }>();
  for (const l of links) {
    if (!l.anchor) continue;
    const cur = anchorCounts.get(l.anchor) ?? { backlinks: 0, domains: new Set<string>() };
    cur.backlinks++;
    cur.domains.add(l.domainFrom);
    anchorCounts.set(l.anchor, cur);
  }
  const anchors: AnchorItem[] = [...anchorCounts.entries()].map(([anchor, v]) => ({ anchor, backlinks: v.backlinks, referringDomains: v.domains.size, firstSeen: day(300), rank: 120, spamScore: null }));
  const countries: Record<string, number> = {};
  const tlds: Record<string, number> = {};
  for (const d of domains) {
    if (d.country) countries[d.country] = (countries[d.country] ?? 0) + 1;
    const tld = d.domain.split(".").pop()!;
    tlds[tld] = (tlds[tld] ?? 0) + 1;
  }
  const dofollow = links.filter((l) => l.dofollow).length;
  const history: HistoryPoint[] = Array.from({ length: 12 }, (_, i) => {
    const month = addMonths(addDays(today, -daysAgo).slice(0, 7), -(11 - i));
    return {
      date: `${month}-01`,
      rank: 140 + i * 4,
      backlinks: Math.round(links.length * (0.6 + i * 0.035)),
      referringDomains: Math.round(domains.length * (0.65 + i * 0.03)),
      newBacklinks: 3 + (i % 4),
      lostBacklinks: 1 + (i % 3),
      newReferringDomains: 1 + (i % 2),
      lostReferringDomains: i % 3 === 0 ? 1 : 0,
    };
  });
  return {
    domain: DEMO.richDomain,
    collectedAt,
    summary: {
      target: DEMO.richDomain,
      rank: recent ? 186 : 171,
      backlinks: links.length,
      referringDomains: domains.length,
      referringMainDomains: domains.length,
      referringPages: links.length,
      referringIps: domains.length - 2,
      nofollowBacklinks: links.length - dofollow,
      dofollowBacklinks: dofollow,
      brokenBacklinks: links.filter((l) => ERROR_PATHS.some((p) => l.urlTo === urlOf(p))).length,
      spamScore: recent ? 12 : 9,
      firstSeen: day(700),
      countries,
      tlds,
      linkTypes: { anchor: links.filter((l) => l.itemType === "anchor").length, image: links.filter((l) => l.itemType === "image").length },
    },
    referringDomains: { total: referring.length, items: referring },
    backlinks: { total: links.length, items: links },
    anchors: { total: anchors.length, items: anchors },
    history,
    costUsd: recent ? 0.36 : 0.34,
    cachedCalls: [],
  };
}

/** Écrit dans le cache les domaines et liens du relevé, au format `{ v: 1, data }` des appels du vrai relevé. */
async function saveSpamCache(prisma: PrismaClient, survey: SurveyData, today: string, daysAgo: number): Promise<void> {
  const collectedAt = at(today, -daysAgo, 14, 5);
  const entries = [
    ["domains", survey.referringDomains],
    ["links", survey.backlinks],
  ] as const;
  for (const [id, list] of entries) {
    const target = backlinksTarget(id, DEMO.richDomain, SURVEY_LIMITS);
    const kind = BACKLINKS_CACHE_KINDS[id];
    const payload = JSON.stringify({ v: 1, data: list });
    await prisma.seoLabsCache.create({
      data: { kind, target, locationCode: BACKLINKS_CACHE_LOCATION_CODE, languageCode: BACKLINKS_CACHE_LANGUAGE_CODE, payload, itemCount: list.items.length, collectedAt },
    });
  }
}

export const BACKLINK_SNAPSHOT_DAYS_AGO = { previous: 37, last: 2 } as const;

export async function seedBacklinks(prisma: PrismaClient, siteId: string, today: string): Promise<{ snapshots: number; links: number; domains: number }> {
  const ctx = buildAnchorContext({ name: DEMO.richName, domain: DEMO.richDomain }, KEYWORDS.map((k) => k.query));
  const store = createBacklinksStore(prisma);
  let links = 0;
  let domains = 0;
  for (const [daysAgo, recent] of [
    [BACKLINK_SNAPSHOT_DAYS_AGO.previous, false],
    [BACKLINK_SNAPSHOT_DAYS_AGO.last, true],
  ] as const) {
    const survey = surveyFor(today, daysAgo, recent);
    const data = buildSnapshotData(survey, ctx);
    const { id } = await store.saveSnapshot(siteId, data);
    await prisma.seoBacklinkSnapshot.update({ where: { id }, data: { createdAt: at(today, -daysAgo, 14, 6) } });
    links += data.backlinks.length;
    domains += data.referringDomainRows.length;
    // Relevé en cache (`SeoLabsCache`, comme l'écrit le vrai relevé) : c'est lui qui porte le score de spam lu par les écrans
    // « Domaines » et « Liens ». Seul le plus récent compte (la lecture ignore le score des relevés anciens).
    if (recent) await saveSpamCache(prisma, survey, today, daysAgo);
  }
  await prisma.seoDisavow.createMany({
    data: [
      { siteId, type: "domain", value: "annuaire-seo-gratuit.example", note: "Annuaire automatique, score de spam 78 : liens non sollicités.", createdAt: at(today, -12, 10) },
      { siteId, type: "url", value: "https://liens-pas-chers.example/annuaire/107", note: "Page de liens achetés par un ancien prestataire.", createdAt: at(today, -12, 10, 5) },
    ],
  });
  return { snapshots: 2, links, domains };
}

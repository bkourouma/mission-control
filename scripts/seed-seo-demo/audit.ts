/**
 * Audit technique du site riche : deux audits réussis à une semaine d'écart, mesures PageSpeed sur 30 jours.
 *
 * Les pages et les liens passent par le VRAI magasin du robot (`createPrismaAuditStore` : savePages puis finalizeLinks, qui
 * calcule les liens entrants, les liens cassés et les cibles), puis par le VRAI moteur de contrôles (`finalizeAudit` :
 * LinkRank, problèmes de tous niveaux, données structurées, compteurs et score de santé). Seules les colonnes du chantier
 * « seo-rivaliser » (simhash, en-têtes de sécurité, formats d'image, score d'optimisation) sont écrites ensuite, faute
 * d'écrivain réel à ce jour (lot 1 en cours).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { finalizeAudit } from "@/lib/seo/audit/checks-run";
import type { PageBatchItem } from "@/lib/seo/audit/crawl-types";
import { createPrismaAuditStore } from "@/lib/seo/audit/persist";
import { buildSettingsSnapshot } from "@/lib/seo/audit/schedule-settings";
import type { AuditSiteFactsExtended } from "@/lib/seo/audit/site-facts";
import type { SchemaDoc, SchemaItem, SchemaNode, SchemaValue } from "@/lib/seo/audit/structured-types";
import type { AuditLinkData, AuditPageData } from "@/lib/seo/audit/types";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import { BASE_URL, DEMO, PAGES, SPEED_PATHS, urlOf, type PageDef } from "./catalogue";
import { addDays, at, daysFrom, hexOf, rngFor, round, type Rng } from "./outils";

/** Jours (avant aujourd'hui) des deux audits. */
export const AUDIT_DAYS_AGO = { previous: 8, last: 1 } as const;

// ─────────────────────────────────────────────────────────────
// Données structurées
// ─────────────────────────────────────────────────────────────

const node = (types: string[], props: Record<string, SchemaValue | SchemaValue[]>): SchemaNode => ({
  types,
  props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, Array.isArray(v) ? v : [v]])),
});

function schemaFor(p: PageDef): { doc: SchemaDoc | null; types: string[]; invalid: number } {
  const url = urlOf(p.path);
  const items: SchemaItem[] = [];
  const add = (n: SchemaNode) => items.push({ syntax: "jsonld", node: n, context: "https://schema.org", block: items.length });
  if (p.kind === "error" || p.kind === "redirect") return { doc: null, types: [], invalid: 0 };
  if (p.path === "/blog/frais-agence-immobiliere-cote-divoire") {
    // Bloc JSON-LD illisible (virgule en trop) : aucun élément, un bloc invalide.
    return { doc: { v: 1, items: [], truncated: false }, types: [], invalid: 1 };
  }
  if (p.kind === "home") {
    add(
      node(["Organization"], {
        name: "Démo Immobilier",
        url: `${BASE_URL}/`,
        logo: `${BASE_URL}/logo.png`,
        telephone: "+225 27 00 00 00 00",
        address: node(["PostalAddress"], { streetAddress: "Boulevard Latrille", addressLocality: "Abidjan", addressCountry: "CI" }),
      }),
    );
    add(node(["WebSite"], { name: "Démo Immobilier", url: `${BASE_URL}/` }));
  } else if (p.kind === "listing") {
    const ref = Number(p.path.replace(/\D/g, "").slice(0, 4));
    const offer =
      ref >= 1020 && ref <= 1025
        ? node(["Offer"], { priceCurrency: "XOF", availability: "https://schema.org/InStock" }) // prix absent
        : node(["Offer"], { price: 150000 + (ref % 7) * 25000, priceCurrency: "XOF", availability: "https://schema.org/InStock" });
    add(node(["Product"], { name: p.h1 ?? "Annonce", description: p.description ?? "Annonce immobilière", offers: offer, ...(ref % 3 === 0 ? {} : { image: `${url}/photo-1.jpg` }) }));
  } else if (p.kind === "blog") {
    const badDate = p.path === "/blog/investir-immobilier-abidjan";
    const noAuthor = p.path === "/blog/bail-habitation-cote-divoire";
    add(
      node(["Article"], {
        headline: p.title ?? "",
        datePublished: badDate ? "05/12/2026" : "2026-09-14",
        dateModified: "2026-11-20",
        image: `${url}/couverture.jpg`,
        ...(noAuthor ? {} : { author: node(["Person"], { name: "Mariam Kouassi" }) }),
      }),
    );
  } else if (p.path === "/faq") {
    add(
      node(["FAQPage"], {
        mainEntity: [
          node(["Question"], { name: "Quels documents pour louer ?", acceptedAnswer: node(["Answer"], { text: "Une pièce d'identité, trois bulletins de salaire et une attestation de travail." }) }),
          node(["Question"], { name: "Combien de mois de caution ?", acceptedAnswer: node(["Answer"], { text: "En général deux mois de caution et deux mois d'avance." }) }),
        ],
      }),
    );
  } else if (p.kind === "category" || p.kind === "district") {
    add(
      node(["BreadcrumbList"], {
        itemListElement: [
          node(["ListItem"], { position: 1, name: "Accueil", item: `${BASE_URL}/` }),
          node(["ListItem"], { position: 2, name: p.h1 ?? p.title ?? "Rubrique", item: url }),
        ],
      }),
    );
  }
  if (items.length === 0) return { doc: { v: 1, items: [], truncated: false }, types: [], invalid: 0 };
  return { doc: { v: 1, items, truncated: false }, types: [...new Set(items.map((i) => i.node.types[0]!))], invalid: 0 };
}

// ─────────────────────────────────────────────────────────────
// Pages d'un audit
// ─────────────────────────────────────────────────────────────

interface AuditPlan {
  label: "previous" | "last";
  dayOffset: number;
}

/** État d'une page à un audit donné (titre, statut, description) : l'audit précédent diffère sur quelques pages. */
function pageAt(p: PageDef, plan: AuditPlan): PageDef | null {
  if (plan.label === "last") return p;
  if (p.newInLastAudit) return null;
  if (p.previousStatus === 200) {
    const title = p.path.includes("treichville") ? "Appartement à louer à Treichville" : "Nos conseils immobiliers 2023";
    return { ...p, kind: p.path.startsWith("/blog") ? "blog" : "category", status: 200, title, h1: title, description: `${title} — Démo Immobilier.`, words: 640 };
  }
  if (p.kind === "listing") {
    const ref = Number(p.path.replace(/\D/g, "").slice(0, 4));
    if (ref >= 1015 && ref <= 1019) return { ...p, description: null };
  }
  return p;
}

/** Profondeur (clics depuis l'accueil) par parcours en largeur ; les redirections mènent à leur cible. */
function depths(pages: PageDef[]): Map<string, number> {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const out = new Map<string, number>([["/", 0]]);
  const queue = ["/"];
  while (queue.length) {
    const path = queue.shift()!;
    const page = byPath.get(path);
    if (!page) continue;
    const next = [...page.links, ...(page.redirectTo ? [page.redirectTo] : [])];
    for (const to of next) {
      if (!byPath.has(to) || out.has(to)) continue;
      out.set(to, out.get(path)! + 1);
      queue.push(to);
    }
  }
  return out;
}

const SECURITY_VARIANTS = [
  { hsts: true, csp: false, xContentTypeOptions: true, xFrameOptions: true, referrerPolicy: true },
  { hsts: true, csp: false, xContentTypeOptions: true, xFrameOptions: true, referrerPolicy: false },
  { hsts: true, csp: true, xContentTypeOptions: true, xFrameOptions: true, referrerPolicy: true },
  { hsts: false, csp: false, xContentTypeOptions: false, xFrameOptions: false, referrerPolicy: false },
] as const;

function securityHeadersFor(p: PageDef): string {
  const variant = p.kind === "home" ? 2 : p.kind === "blog" ? 1 : p.kind === "error" ? 3 : 0;
  return JSON.stringify(SECURITY_VARIANTS[variant]);
}

/** Empreinte de quasi-doublon (64 bits, hexadécimal minuscule, 16 caractères). Riviera et Angré ne diffèrent que de 2 bits. */
function simhashFor(p: PageDef): string | null {
  if (p.kind === "error" || p.kind === "redirect") return null;
  const key = p.path === "/annonces/ref-1012-bis" ? "/annonces/ref-1012" : p.path;
  if (p.path === "/quartiers/angre") {
    const base = BigInt(`0x${hexOf("simhash:/quartiers/riviera")}`);
    return (base ^ 0b101n).toString(16).padStart(16, "0");
  }
  return hexOf(`simhash:${key}`);
}

function pageData(p: PageDef, depth: number | undefined, rng: Rng, crawledAt: Date): AuditPageData {
  const status = p.status ?? 200;
  const url = urlOf(p.path);
  const html = status !== 301 && status !== 302;
  const schema = schemaFor(p);
  const slow = p.path === "/vente" ? 3200 : p.path === "/blog" ? 2100 : null;
  const images = p.kind === "listing" ? 12 : p.kind === "blog" ? 5 : p.kind === "home" ? 9 : html ? 3 : 0;
  const noindex = p.path === "/politique-confidentialite";
  const canonical = !html || status >= 400 ? null : p.path === "/quartiers/zone-4" ? urlOf("/location/appartement-meuble-zone-4") : url;
  return {
    url,
    finalUrl: p.redirectTo ? urlOf(p.redirectTo) : url,
    statusCode: status,
    redirectChain: p.redirectTo ? [{ url, status }] : [],
    depth: depth ?? null,
    responseMs: slow ?? Math.round((p.kind === "listing" ? 620 : 380) * rng.noise(0.35)),
    htmlBytes: html ? Math.round(18_000 + p.words * 9 * rng.noise(0.1)) : 0,
    cssBytes: html ? 48_200 : null,
    jsBytes: html ? (p.kind === "listing" ? 386_000 : 214_000) : null,
    imageBytes: html ? images * (p.kind === "listing" ? 152_000 : 64_000) : null,
    contentType: html ? "text/html; charset=utf-8" : null,
    title: html ? p.title : null,
    titleLength: html && p.title ? p.title.length : null,
    metaDescription: html ? p.description : null,
    metaDescriptionLength: html && p.description ? p.description.length : null,
    h1: html ? p.h1 : null,
    h1Count: !html || !p.h1 ? 0 : p.path === "/faq" ? 2 : 1,
    canonical,
    robotsMeta: noindex ? "noindex, follow" : null,
    xRobotsTag: null,
    indexable: status === 200 && !noindex,
    blockedByRobots: false,
    hreflang: [],
    lang: html ? "fr" : null,
    internalLinksOut: p.links.length,
    externalLinksOut: p.kind === "blog" ? 2 : p.path === "/a-propos" ? 2 : 0,
    brokenLinksOut: 0, // calculé par finalizeLinks
    inlinks: 0, // calculé par finalizeLinks
    imagesCount: images,
    imagesWithoutAlt: p.kind === "listing" ? 4 + (p.words % 5) : p.path === "/" ? 2 : 0,
    schemaTypes: schema.types,
    mixedContentCount: p.path === "/blog/acheter-terrain-abidjan-guide" ? 2 : 0,
    schemaInvalidCount: schema.invalid,
    schemaItems: html && status === 200 ? schema.doc : null,
    inSitemap: (status === 200 && !noindex && p.path !== "/blog") || p.path === "/blog/ancien-article-2023" || p.path === "/vente/villas",
    linkRank: null,
    wordCount: html ? p.words : null,
    contentHash: html ? hexOf(`contenu:${p.path === "/annonces/ref-1012-bis" ? "/annonces/ref-1012" : p.path}`, 40) : null,
    rendered: false,
    fetchError: null,
    crawledAt,
  };
}

function linksOf(p: PageDef, present: Set<string>): AuditLinkData[] {
  const from = urlOf(p.path);
  const out: AuditLinkData[] = p.links
    .filter((to) => present.has(to))
    .map((to) => ({ fromUrl: from, toUrl: urlOf(to), toPageUrl: urlOf(to), isInternal: true, nofollow: false, anchor: anchorFor(to), toStatus: null }));
  if (p.kind === "blog") {
    out.push({ fromUrl: from, toUrl: "https://www.guide-abidjan.example/logement", toPageUrl: null, isInternal: false, nofollow: false, anchor: "guide du logement", toStatus: 200 });
    out.push({ fromUrl: from, toUrl: "http://annuaire-ci.example/agences", toPageUrl: null, isInternal: false, nofollow: true, anchor: "annuaire des agences", toStatus: 200 });
  }
  if (p.path === "/a-propos") {
    out.push({ fromUrl: from, toUrl: "https://ancien-partenaire.example/", toPageUrl: null, isInternal: false, nofollow: false, anchor: "notre ancien partenaire", toStatus: 404 });
    out.push({ fromUrl: from, toUrl: "https://www.facebook.com/demo-immobilier", toPageUrl: null, isInternal: false, nofollow: true, anchor: "Facebook", toStatus: 200 });
  }
  return out;
}

function anchorFor(path: string): string {
  if (path === "/") return "Accueil";
  const page = PAGES.find((p) => p.path === path);
  return (page?.h1 ?? page?.title ?? path).slice(0, 80);
}

function siteFacts(today: string, pagesInSitemap: number): AuditSiteFactsExtended {
  const sitemap = `${BASE_URL}/sitemap.xml`;
  const robots = `User-agent: *\nDisallow: /admin/\nDisallow: /recherche\n\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: Google-Extended\nDisallow: /\n\nSitemap: ${sitemap}\n`;
  return {
    scopeDomain: DEMO.richDomain,
    robotsTxt: {
      present: true,
      valid: true,
      text: robots,
      status: 200,
      bytes: robots.length,
      fetchError: null,
      isHtml: false,
      syntaxErrors: [],
      sitemapsDeclared: [sitemap],
      crawlDelay: null,
      blocksAll: false,
      aiBots: { gptbot: false, claudebot: false, perplexitybot: false, "google-extended": true, ccbot: true },
    },
    sitemaps: [{ url: sitemap, found: true, urlCount: pagesInSitemap, status: 200, declaredInRobots: true, isIndex: false, error: null }],
    httpRedirectsToHttps: true,
    http: { homeHttpStatus: 301, redirectsToHttps: true, redirectStatus: 301, error: null },
    certificate: { valid: true, validUntil: new Date(`${addDays(today, 24)}T12:00:00.000Z`), hostnameMatch: true, subjectNames: [DEMO.richDomain, `www.${DEMO.richDomain}`], issuer: "R11", error: null },
    crawl: { limitReached: false, sitemapTruncated: false, resourceProbes: 24, robotsRespected: true, renderJs: false },
  };
}

// ─────────────────────────────────────────────────────────────
// PageSpeed (30 jours, mobile et ordinateur)
// ─────────────────────────────────────────────────────────────

const SPEED_RECOMMENDATIONS = [
  { id: "render-blocking-resources", title: "Éliminez les ressources qui bloquent le rendu", description: "Les feuilles de style et scripts chargés en tête retardent le premier affichage.", estimatedGain: { ms: 620, bytes: null } },
  { id: "modern-image-formats", title: "Diffusez les images dans des formats récents", description: "Les formats WebP et AVIF sont plus légers que JPEG et PNG.", estimatedGain: { ms: 480, bytes: 412_000 } },
  { id: "unused-javascript", title: "Réduisez le JavaScript inutilisé", description: "Une partie du JavaScript chargé n'est pas exécutée sur cette page.", estimatedGain: { ms: 310, bytes: 128_000 } },
  { id: "unsized-images", title: "Les images n'ont pas de largeur ni de hauteur explicites", description: "Indiquez width et height pour éviter les décalages de mise en page.", estimatedGain: { ms: null, bytes: null } },
];

async function seedPageSpeed(prisma: PrismaClient, siteId: string, today: string, auditIds: Record<string, string>): Promise<number> {
  const rng = rngFor("pagespeed");
  const rows = [];
  const firstDay = addDays(today, -29);
  for (const day of daysFrom(firstDay, today)) {
    const auditId = day === addDays(today, -AUDIT_DAYS_AGO.last) ? auditIds.last : day === addDays(today, -AUDIT_DAYS_AGO.previous) ? auditIds.previous : null;
    for (const path of SPEED_PATHS) {
      for (const device of ["MOBILE", "DESKTOP"] as const) {
        const mobile = device === "MOBILE";
        const heavy = path !== "/" ? 1.15 : 1;
        const lcp = Math.round((mobile ? 3100 : 1500) * heavy * rng.noise(0.15));
        const score = Math.max(20, Math.min(100, Math.round((mobile ? 64 : 91) / heavy + rng.range(-6, 6))));
        rows.push({
          siteId,
          auditId,
          url: urlOf(path),
          device,
          date: day,
          fetchedAt: at(day, 0, 3, 20),
          cruxLcpMs: Math.round((mobile ? 2900 : 1700) * heavy * rng.noise(0.05)),
          cruxInpMs: Math.round((mobile ? 240 : 110) * rng.noise(0.08)),
          cruxCls: round((path === "/location/appartement-cocody" ? 0.19 : 0.06) * rng.noise(0.1), 3),
          cruxScope: path === "/" ? "URL" : "ORIGINE",
          labScore: score,
          labLcpMs: lcp,
          labCls: round((path === "/location/appartement-cocody" ? 0.21 : 0.04) * rng.noise(0.2), 3),
          labTbtMs: Math.round((mobile ? 420 : 90) * heavy * rng.noise(0.25)),
          recommendations: JSON.stringify(mobile ? SPEED_RECOMMENDATIONS : SPEED_RECOMMENDATIONS.slice(1, 3)),
          error: null,
        });
      }
    }
  }
  await prisma.pageSpeedMeasure.createMany({ data: rows });
  return rows.length;
}

// ─────────────────────────────────────────────────────────────
// Orchestration
// ─────────────────────────────────────────────────────────────

export interface AuditSeedResult {
  auditIds: { previous: string; last: string };
  pages: number;
  speedMeasures: number;
}

export async function seedAudits(prisma: PrismaClient, siteId: string, today: string): Promise<AuditSeedResult> {
  await prisma.siteAuditSettings.create({
    // Audit à la demande seulement : aucun robot ne part tout seul vers le domaine fictif.
    data: { siteId, frequency: "MANUAL", hour: 2, minute: 0, weekday: 1, bot: "MOBILE", speedPages: JSON.stringify(SPEED_PATHS.filter((p) => p !== "/").map(urlOf)) },
  });
  const settings = buildSettingsSnapshot({ ...DEFAULT_AUDIT_SETTINGS, frequency: "MANUAL", speedPages: SPEED_PATHS.filter((p) => p !== "/").map(urlOf) });

  const plans: AuditPlan[] = [
    { label: "previous", dayOffset: -AUDIT_DAYS_AGO.previous },
    { label: "last", dayOffset: -AUDIT_DAYS_AGO.last },
  ];
  const auditIds: Record<string, string> = {};
  for (const plan of plans) {
    const startedAt = at(today, plan.dayOffset, 2, 4);
    const audit = await prisma.siteAudit.create({
      data: { siteId, status: "RUNNING", trigger: plan.label === "last" ? "MANUAL" : "SCHEDULED", queuedAt: at(today, plan.dayOffset, 2, 0), startedAt, heartbeatAt: startedAt, settingsSnapshot: JSON.stringify(settings) },
    });
    auditIds[plan.label] = audit.id;
  }

  // Mesures de vitesse AVANT l'évaluation : les contrôles de performance lisent celles du jour de l'audit.
  const speedMeasures = await seedPageSpeed(prisma, siteId, today, auditIds);

  let pageCount = 0;
  for (const plan of plans) {
    const auditId = auditIds[plan.label]!;
    const rng = rngFor(`audit:${plan.label}`);
    const startedAt = at(today, plan.dayOffset, 2, 4);
    const pages = PAGES.map((p) => pageAt(p, plan)).filter((p): p is PageDef => p !== null);
    const present = new Set(pages.map((p) => p.path));
    const depth = depths(pages);
    const items: PageBatchItem[] = pages.map((p, i) => ({
      page: pageData(p, depth.get(p.path), rng, new Date(startedAt.getTime() + (i + 1) * 1_500)),
      links: linksOf(p, present),
    }));
    const store = createPrismaAuditStore(auditId);
    await store.savePages(items);
    await store.finalizeLinks();
    const inSitemap = items.filter((i) => i.page.inSitemap).length;
    await prisma.siteAudit.update({
      where: { id: auditId },
      data: { siteFacts: JSON.stringify(siteFacts(today, inSitemap)), pagesDiscovered: pages.length, pagesCrawled: pages.length },
    });
    await finalizeAudit(auditId);

    // Colonnes « seo-rivaliser » de chaque page (pas encore écrites par le robot).
    const stored = await prisma.auditPage.findMany({ where: { auditId }, select: { id: true, url: true } });
    const byUrl = new Map(pages.map((p) => [urlOf(p.path), p]));
    await prisma.$transaction(
      stored.map((row) => {
        const p = byUrl.get(row.url)!;
        const html = p.kind !== "redirect" && p.kind !== "error";
        return prisma.auditPage.update({
          where: { id: row.id },
          data: {
            simhash: simhashFor(p),
            securityHeaders: p.kind === "redirect" ? null : securityHeadersFor(p),
            imagesLegacyFormat: html ? (p.kind === "listing" ? 5 + (p.words % 4) : p.kind === "blog" ? 2 : p.kind === "home" ? 3 : 0) : null,
            imagesWithoutSize: html ? (p.kind === "listing" ? 3 : p.kind === "home" ? 2 : 0) : null,
          },
        });
      }),
    );

    // Score d'optimisation (approximation documentée) : part des pages sans erreur NI avertissement.
    const counted = await prisma.auditPage.count({ where: { auditId, blockedByRobots: false } });
    const flagged = await prisma.auditIssue.groupBy({ by: ["pageId"], where: { auditId, pageId: { not: null }, severity: { in: ["ERROR", "WARNING"] } } });
    const optimizationScore = counted > 0 ? round(((counted - flagged.length) / counted) * 100, 1) : null;
    const finishedAt = new Date(startedAt.getTime() + 11 * 60_000 + pages.length * 1_500);
    await prisma.siteAudit.update({ where: { id: auditId }, data: { optimizationScore, finishedAt, heartbeatAt: finishedAt } });
    pageCount += pages.length;
  }
  return { auditIds: { previous: auditIds.previous!, last: auditIds.last! }, pages: pageCount, speedMeasures };
}

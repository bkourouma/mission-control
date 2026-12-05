import { z } from "zod";
import type { Prisma, SeoKeyword } from "@/generated/prisma/client";
import { readMaxKeywordsPerSite } from "@/lib/dataforseo/caps";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { parseKeywordImport, type ImportIgnored } from "@/lib/seo/keyword-import";
import { countryLabelFor, resolveCityPlace } from "@/lib/seo/keyword-location";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { ONE_PLACE_AT_A_TIME, keywordPlacePhrase } from "@/lib/seo/rank-keyword-place";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { parseTags, type KeywordIntent, type RankDevice } from "@/lib/seo/rank-types";
import { normalizeQuery, QUERY_MAX, type KeywordStatus } from "@/lib/serp";

/**
 * Mots-clés suivis d'un site du module SEO (F4). Les mots-clés sont rattachés au Site (`seoSiteId`) ; `siteId` reste
 * l'UUID Umami du site s'il en a un, sinon l'identifiant du Site (règle de cohérence de docs/ARCHITECTURE.md).
 * Toute lecture des mots-clés d'un site passe par `seoSiteId`.
 */

/** Mots-clés TRACKED (relevés chaque semaine, donc payants) au plus par site. */
/** 500 par défaut ; réglable par `SEO_MAX_KEYWORDS_PER_SITE` (lu côté serveur). */
export const MAX_SITE_KEYWORDS = readMaxKeywordsPerSite();
export const QUERY_MIN = 2;
export const TAG_MAX_LENGTH = 40;
export const TAGS_MAX = 20;
export const PAGE_MAX_LENGTH = 500;

export type KeywordSource = "manual" | "csv" | "gsc" | "agent" | "serper";

// ─────────────────────────────────────────────────────────────
// Validation (fonctions pures)
// ─────────────────────────────────────────────────────────────

/** Étiquettes : minuscules, rognées, sans doublon, 20 au plus de 40 caractères. */
export function normalizeTags(tags: readonly unknown[] | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    if (typeof raw !== "string") continue;
    const tag = raw.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase().slice(0, TAG_MAX_LENGTH).trim();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/** Fusionne deux listes d'étiquettes (ordre conservé, sans doublon, 20 au plus). */
export function mergeTags(a: readonly string[], b: readonly string[]): string[] {
  return normalizeTags([...a, ...b]);
}

/**
 * Page cible : URL http(s) ou chemin commençant par « / » (500 caractères au plus). Vide ou null = pas de page (null).
 * Valeur non vide invalide : HttpError 400.
 */
export function normalizePage(value: string | null | undefined): string | null {
  const page = (value ?? "").trim();
  if (!page) return null;
  if (page.length > PAGE_MAX_LENGTH) throw new HttpError(400, `La page cible dépasse ${PAGE_MAX_LENGTH} caractères.`);
  if (page.startsWith("/") && !page.startsWith("//") && !/\s/.test(page)) return page;
  try {
    const url = new URL(page);
    if ((url.protocol === "http:" || url.protocol === "https:") && !/\s/.test(page)) return page;
  } catch {
    // tombe dans l'erreur ci-dessous
  }
  throw new HttpError(400, "La page cible doit être une adresse http(s) ou un chemin commençant par « / ».");
}

function validLocationCode(code: number | null | undefined): number | null {
  if (code == null) return null;
  if (!Number.isInteger(code) || code <= 0) throw new HttpError(400, "Le code de lieu doit être un entier positif.");
  return code;
}

function normalizeLanguage(code: string | null | undefined): string | null {
  const value = (code ?? "").trim().toLowerCase();
  if (!value) return null;
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(value)) throw new HttpError(400, "Le code de langue est invalide.");
  return value;
}

const trimmedOrNull = (value: string | null | undefined): string | null => {
  const text = (value ?? "").trim();
  return text ? text.slice(0, 120) : null;
};

// ─────────────────────────────────────────────────────────────
// Schémas Zod (partagés par les routes)
// ─────────────────────────────────────────────────────────────

const optionalNullableString = z.string({ error: "Texte attendu." }).nullable().optional();
/** Ville (facultative) : résolue côté serveur en code de lieu DataForSEO dans le pays du site ; vide = lieu du site. */
const optionalCity = z.string({ error: "Ville invalide." }).max(120, "Nom de ville trop long.").nullable().optional();

export const keywordItemSchema = z.object({
  query: z.string({ error: "Le mot-clé est obligatoire." }).max(1000, "Mot-clé trop long."),
  tags: z.array(z.string({ error: "Étiquette invalide." })).max(100, "Trop d'étiquettes.").optional(),
  page: optionalNullableString,
  locationCode: z.number({ error: "Code de lieu invalide." }).int().nullable().optional(),
  locationLabel: optionalNullableString,
  languageCode: optionalNullableString,
  city: optionalCity,
});

export const keywordAddSchema = z.union(
  [
    z.object({ items: z.array(keywordItemSchema).min(1, "Aucun mot-clé fourni.").max(5000, "5 000 mots-clés au plus par envoi.") }),
    keywordItemSchema,
  ],
  {
    // Message en français (zod : « Invalid input ») : celui de la branche concernée si le corps a l'une des deux formes.
    error: (issue) => {
      const input = issue.input as Record<string, unknown> | null | undefined;
      const branch = input && typeof input === "object" ? ("items" in input ? 0 : "query" in input ? 1 : -1) : -1;
      return (issue.code === "invalid_union" ? issue.errors[branch]?.[0]?.message : undefined) ?? "Indiquez un mot-clé (« query ») ou une liste de mots-clés (« items »).";
    },
  },
);

export const keywordPatchSchema = z
  .object({
    status: z.enum(["TRACKED", "REJECTED", "PROPOSED"], { error: "Statut invalide." }).optional(),
    tags: z.array(z.string({ error: "Étiquette invalide." })).max(100, "Trop d'étiquettes.").optional(),
    page: optionalNullableString,
    locationCode: z.number({ error: "Code de lieu invalide." }).int().nullable().optional(),
    locationLabel: optionalNullableString,
    languageCode: optionalNullableString,
    city: optionalCity,
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Aucune modification fournie." });

export const keywordImportSchema = z.object({
  content: z.string({ error: "Le contenu du fichier est obligatoire." }),
  filename: z.string().max(260).optional(),
  tags: z.array(z.string()).max(100).optional(),
  /** Ville commune à tous les mots-clés du fichier (facultatif). */
  city: optionalCity,
  /** Vrai : devis seulement (rapport et coût de l'ajout), rien n'est écrit. */
  dryRun: z.boolean({ error: "« dryRun » doit être un booléen." }).optional(),
});

export const gscImportSchema = z.object({
  days: z.number({ error: "Nombre de jours invalide." }).int().min(1, "Au moins 1 jour.").max(480, "480 jours au plus.").optional(),
  limit: z.number({ error: "Limite invalide." }).int().min(1, "Au moins 1.").max(MAX_SITE_KEYWORDS, `${MAX_SITE_KEYWORDS} au plus.`).optional(),
  minImpressions: z.number({ error: "Seuil invalide." }).int().min(0).max(1_000_000).optional(),
  tags: z.array(z.string()).max(100).optional(),
});

export const keywordListQuerySchema = z.object({
  status: z.enum(["TRACKED", "REJECTED", "PROPOSED"], { error: "Statut invalide." }).optional(),
  tag: z.string().max(100).optional(),
  q: z.string().max(200).optional(),
});

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export interface KeywordItemInput {
  query: string;
  tags?: string[];
  page?: string | null;
  locationCode?: number | null;
  locationLabel?: string | null;
  languageCode?: string | null;
  /** Ville : si renseignée, elle est résolue et remplace `locationCode` / `locationLabel`. */
  city?: string | null;
}

export interface KeywordMetricLite {
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
}

export interface LastRankDto {
  /** Lundi de la dernière semaine relevée du site. */
  weekStart: string;
  /** Position (1-100), null = non classé, undefined = pas de relevé pour cet appareil. */
  mobile: number | null | undefined;
  desktop: number | null | undefined;
}

export interface SiteKeywordDto {
  id: string;
  query: string;
  status: KeywordStatus;
  tags: string[];
  page: string | null;
  locationCode: number | null;
  locationLabel: string | null;
  languageCode: string | null;
  source: string;
  reason: string | null;
  createdAt: string;
  metric: KeywordMetricLite | null;
  lastRank: LastRankDto | null;
}

export interface KeywordCounts {
  tracked: number;
  proposed: number;
  rejected: number;
  limit: number;
  remaining: number;
}

export interface SiteKeywordsDto {
  keywords: SiteKeywordDto[];
  counts: KeywordCounts;
  orphans: { count: number; attachable: number };
}

export interface AddReport {
  added: number;
  /** Déjà connus (écartés ou proposés), remis en suivi. */
  reactivated: number;
  alreadyTracked: number;
  tooShort: number;
  /** Requêtes non ajoutées faute de place (plafond de mots-clés suivis atteint, 500 par défaut). */
  overLimit: string[];
  /** Requêtes refusées (page cible, lieu ou langue invalides, ou trop longues). */
  invalid: string[];
  /**
   * Requêtes déjà suivies, rajoutées avec une autre ville : la ville du suivi existant n'est pas modifiée (absent si aucune).
   * Un mot-clé n'a qu'un lieu par site (clé unique `seoSiteId + query`) : il ne peut pas être suivi en plus dans un second lieu.
   */
  cityUnchanged?: string[];
  /** Phrase prête à afficher quand `cityUnchanged` n'est pas vide (absente sinon). */
  notice?: string;
}

export interface AdoptReport {
  adopted: number;
  /** Orphelins dont la requête existe déjà pour ce site (laissés orphelins). */
  skipped: number;
  /** Orphelins suivis laissés orphelins faute de place. */
  overLimit: number;
}

export interface OrphanKeywordDto {
  id: string;
  siteId: string;
  siteDomain: string;
  query: string;
  status: KeywordStatus;
  source: string;
  createdAt: string;
}

export interface ImportReport extends AddReport {
  ignored: ImportIgnored[];
  /** Lignes lues dans le fichier (retenues + ignorées). */
  read: number;
}

export interface GscImportReport {
  /** Requêtes Search Console candidates (au-dessus du seuil, absentes des mots-clés du site). */
  candidates: number;
  /** Requêtes retenues (limite demandée et place restante). */
  selected: number;
  report: AddReport;
}

export interface KeywordPatch {
  status?: KeywordStatus;
  tags?: string[];
  page?: string | null;
  locationCode?: number | null;
  locationLabel?: string | null;
  languageCode?: string | null;
  /** Ville : renseignée = résolue (code + libellé) ; vide ou null = retour au lieu du site. Prioritaire sur `locationCode`. */
  city?: string | null;
}

// ─────────────────────────────────────────────────────────────
// Accès au site
// ─────────────────────────────────────────────────────────────

interface SiteRow {
  id: string;
  domain: string;
  country: string;
  language: string;
  umamiWebsiteId: string | null;
  archivedAt: Date | null;
}

async function loadSite(siteId: string): Promise<SiteRow> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, country: true, language: true, umamiWebsiteId: true, archivedAt: true },
  });
  if (!site) throw new HttpError(404, "Site introuvable.");
  return site;
}

async function loadWritableSite(siteId: string, what = "modifier ses mots-clés"): Promise<SiteRow> {
  const site = await loadSite(siteId);
  if (site.archivedAt) throw new HttpError(400, `Ce site est archivé : réactivez-le pour ${what}.`);
  return site;
}

/** Valeur de SeoKeyword.siteId : l'UUID Umami du site s'il en a un, sinon l'identifiant du Site. */
export const keywordSiteKey = (site: Pick<SiteRow, "id" | "umamiWebsiteId">): string => site.umamiWebsiteId ?? site.id;

const attachKeys = (site: Pick<SiteRow, "id" | "umamiWebsiteId">): string[] => [...new Set([site.umamiWebsiteId, site.id].filter((x): x is string => !!x))];

/** Orphelins (sans Site) que ce site peut reprendre : leur `siteId` est son UUID Umami ou son identifiant. */
export const countAttachableOrphans = (site: Pick<SiteRow, "id" | "umamiWebsiteId">) =>
  prisma.seoKeyword.count({ where: { seoSiteId: null, siteId: { in: attachKeys(site) } } });

const countTracked = (siteId: string) => prisma.seoKeyword.count({ where: { seoSiteId: siteId, status: "TRACKED" } });

// ─────────────────────────────────────────────────────────────
// Lecture
// ─────────────────────────────────────────────────────────────

export async function listSiteKeywords(siteId: string, filter: { status?: KeywordStatus; tag?: string; search?: string } = {}): Promise<SiteKeywordsDto> {
  const site = await loadSite(siteId);
  const where: Prisma.SeoKeywordWhereInput = { seoSiteId: siteId };
  if (filter.status) where.status = filter.status;
  const search = filter.search?.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  if (search) where.query = { contains: search };
  const tag = filter.tag?.trim().toLowerCase();

  const [rows, grouped, orphanCount, attachable, lastWeek] = await Promise.all([
    prisma.seoKeyword.findMany({ where, orderBy: [{ createdAt: "desc" }, { query: "asc" }] }),
    prisma.seoKeyword.groupBy({ by: ["status"], where: { seoSiteId: siteId }, _count: { _all: true } }),
    countOrphanKeywords(),
    countAttachableOrphans(site),
    prisma.seoRankCheck.findFirst({ where: { siteId }, orderBy: { weekStart: "desc" }, select: { weekStart: true } }),
  ]);
  const keywords = tag ? rows.filter((r) => parseTags(r.tags).includes(tag)) : rows;

  // Métriques : une seule requête pour toutes les requêtes affichées, rapprochées par (requête, lieu, langue).
  const places = new Map<string, { locationCode: number; languageCode: string } | null>();
  for (const k of keywords) places.set(k.id, resolveKeywordPlace(k, site));
  const metricRows = keywords.length
    ? await prisma.seoKeywordMetric.findMany({
        where: { query: { in: [...new Set(keywords.map((k) => k.query))] } },
        select: { query: true, locationCode: true, languageCode: true, volume: true, difficulty: true, intent: true, cpc: true },
      })
    : [];
  const metricByKey = new Map(metricRows.map((m) => [`${m.query}|${m.locationCode}|${m.languageCode}`, m]));

  // Dernière semaine relevée du site : lignes légères (jamais la colonne `results`).
  const ranks = new Map<string, { locationCode: number; device: string; position: number | null }[]>();
  if (lastWeek) {
    const checks = await prisma.seoRankCheck.findMany({
      where: { siteId, weekStart: lastWeek.weekStart },
      select: { keywordId: true, device: true, locationCode: true, position: true },
    });
    for (const c of checks) {
      const list = ranks.get(c.keywordId) ?? [];
      list.push(c);
      ranks.set(c.keywordId, list);
    }
  }
  const rankFor = (keywordId: string, device: RankDevice, locationCode: number | undefined): number | null | undefined => {
    const list = (ranks.get(keywordId) ?? []).filter((c) => c.device === device);
    const hit = list.find((c) => c.locationCode === locationCode) ?? list[0];
    return hit ? hit.position : undefined;
  };

  const dtos = keywords.map((k): SiteKeywordDto => {
    const place = places.get(k.id) ?? null;
    const m = place ? metricByKey.get(`${k.query}|${place.locationCode}|${place.languageCode}`) : undefined;
    return {
      ...lightDto(k),
      metric: m ? { volume: m.volume, difficulty: m.difficulty, intent: (m.intent as KeywordIntent | null) ?? null, cpc: m.cpc } : null,
      lastRank: lastWeek
        ? { weekStart: lastWeek.weekStart, mobile: rankFor(k.id, "mobile", place?.locationCode), desktop: rankFor(k.id, "desktop", place?.locationCode) }
        : null,
    };
  });

  const count = (s: KeywordStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
  const tracked = count("TRACKED");
  return {
    keywords: dtos,
    counts: { tracked, proposed: count("PROPOSED"), rejected: count("REJECTED"), limit: MAX_SITE_KEYWORDS, remaining: Math.max(0, MAX_SITE_KEYWORDS - tracked) },
    orphans: { count: orphanCount, attachable },
  };
}

function lightDto(k: SeoKeyword): SiteKeywordDto {
  return {
    id: k.id,
    query: k.query,
    status: k.status,
    tags: parseTags(k.tags),
    page: k.page,
    locationCode: k.locationCode,
    locationLabel: k.locationLabel,
    languageCode: k.languageCode,
    source: k.source,
    reason: k.reason,
    createdAt: k.createdAt.toISOString(),
    metric: null,
    lastRank: null,
  };
}

// ─────────────────────────────────────────────────────────────
// Ajout
// ─────────────────────────────────────────────────────────────

interface PreparedItem {
  query: string;
  tags: string[];
  page: string | null;
  hasPage: boolean;
  locationCode: number | null;
  locationLabel: string | null;
  languageCode: string | null;
  hasPlace: boolean;
}

/** Remplace la ville de chaque élément par son lieu DataForSEO (une résolution par ville distincte). Erreur : HttpError, rien d'écrit. */
async function applyCities(country: string, items: readonly KeywordItemInput[]): Promise<readonly KeywordItemInput[]> {
  const cityOf = (i: KeywordItemInput) => (i.city ?? "").replace(/\s+/g, " ").trim();
  const distinct = [...new Set(items.map(cityOf).filter(Boolean))];
  if (distinct.length === 0) return items;
  const places = new Map<string, Awaited<ReturnType<typeof resolveCityPlace>>>();
  for (const city of distinct) places.set(city, await resolveCityPlace(country, city));
  return items.map((i) => {
    const place = places.get(cityOf(i));
    return place ? { ...i, locationCode: place.locationCode, locationLabel: place.locationLabel } : i;
  });
}

/** Message d'un mot-clé déjà suivi rajouté pour un autre lieu (le lieu suivi est dit en clair, avec la limite actuelle). */
export function placeConflictNotice(conflicts: readonly { query: string; place: string }[]): string | undefined {
  if (conflicts.length === 0) return undefined;
  if (conflicts.length === 1) return `« ${conflicts[0]!.query} » est déjà suivi pour ${conflicts[0]!.place}. ${ONE_PLACE_AT_A_TIME}`;
  const list = conflicts.map((c) => `« ${c.query} » (déjà suivi pour ${c.place})`).join(", ");
  return `${list} : non ajoutés dans le lieu demandé. ${ONE_PLACE_AT_A_TIME}`;
}

export interface AddKeywordsOptions {
  source: KeywordSource;
  /** Vrai : calcule le rapport (villes comprises) sans rien écrire. Sert au devis affiché avant l'ajout. */
  dryRun?: boolean;
}

/** Ajoute en masse des mots-clés au suivi (TRACKED), sans jamais dépasser MAX_SITE_KEYWORDS mots-clés suivis. */
export async function addSiteKeywords(siteId: string, items: readonly KeywordItemInput[], opts: AddKeywordsOptions): Promise<AddReport> {
  const site = await loadWritableSite(siteId, "y ajouter des mots-clés");
  const report: AddReport = { added: 0, reactivated: 0, alreadyTracked: 0, tooShort: 0, overLimit: [], invalid: [] };
  // Villes résolues avant toute écriture : une ville introuvable refuse tout l'envoi (rien n'est enregistré).
  items = await applyCities(site.country, items);

  const prepared = new Map<string, PreparedItem>();
  for (const item of items) {
    const rawLength = item.query.normalize("NFC").trim().replace(/\s+/g, " ").length;
    const query = normalizeQuery(item.query);
    if (query.length < QUERY_MIN) {
      report.tooShort++;
      continue;
    }
    if (rawLength > QUERY_MAX) {
      report.invalid.push(query);
      continue;
    }
    let entry: PreparedItem;
    try {
      entry = {
        query,
        tags: normalizeTags(item.tags),
        page: normalizePage(item.page),
        hasPage: !!(item.page ?? "").trim(),
        locationCode: validLocationCode(item.locationCode),
        locationLabel: trimmedOrNull(item.locationLabel),
        languageCode: normalizeLanguage(item.languageCode),
        hasPlace: item.locationCode != null || !!(item.languageCode ?? "").trim(),
      };
    } catch {
      report.invalid.push(query);
      continue;
    }
    const previous = prepared.get(query);
    if (previous) {
      previous.tags = mergeTags(previous.tags, entry.tags);
      report.alreadyTracked++;
    } else prepared.set(query, entry);
  }
  if (prepared.size === 0) return report;

  const key = keywordSiteKey(site);
  // Mots-clés du site + orphelins de même siteId (même requête = même ligne : on la rattache plutôt que d'en créer une seconde).
  const existing = await prisma.seoKeyword.findMany({ where: { OR: [{ seoSiteId: site.id }, { seoSiteId: null, siteId: { in: attachKeys(site) } }] } });
  const known = new Map<string, SeoKeyword>();
  for (const k of existing) if (!known.has(k.query) || k.seoSiteId === site.id) known.set(k.query, k);
  let room = MAX_SITE_KEYWORDS - existing.filter((k) => k.seoSiteId === site.id && k.status === "TRACKED").length;

  const sitePlace = { country: site.country, countryLabel: countryLabelFor(site.country), locationCode: locationCodeForCountry(site.country) ?? null };
  const conflicts: { query: string; place: string }[] = [];
  const ops: Prisma.PrismaPromise<unknown>[] = [];
  const creations: Prisma.SeoKeywordCreateManyInput[] = [];
  for (const entry of prepared.values()) {
    const current = known.get(entry.query);
    if (current?.status === "TRACKED" && current.seoSiteId === site.id) {
      report.alreadyTracked++;
      // Ville demandée différente du lieu suivi (le lieu du site quand le mot-clé n'a pas de lieu propre). Sans ville : rien à signaler.
      if (entry.locationCode !== null && entry.locationCode !== (current.locationCode ?? sitePlace.locationCode)) {
        (report.cityUnchanged ??= []).push(entry.query);
        conflicts.push({ query: entry.query, place: keywordPlacePhrase(current, sitePlace) });
      }
      const before = parseTags(current.tags);
      const merged = mergeTags(before, entry.tags);
      if (JSON.stringify(merged) !== JSON.stringify(before)) {
        ops.push(prisma.seoKeyword.update({ where: { id: current.id }, data: { tags: JSON.stringify(merged), siteDomain: site.domain } }));
      }
      continue;
    }
    if (room <= 0) {
      report.overLimit.push(entry.query);
      continue;
    }
    room--;
    if (current) {
      const data: Prisma.SeoKeywordUpdateInput = {
        status: "TRACKED",
        tags: JSON.stringify(mergeTags(parseTags(current.tags), entry.tags)),
        siteDomain: site.domain,
      };
      if (current.seoSiteId !== site.id) {
        data.seoSite = { connect: { id: site.id } };
        // Mot-clé hérité (orphelin) rattaché ici : ses relevés orphelins suivent (voir adoptOrphans).
        ops.push(prisma.seoRankCheck.updateMany({ where: { keywordId: current.id, siteId: null }, data: { siteId: site.id } }));
      }
      if (entry.hasPage) data.page = entry.page;
      if (entry.hasPlace) {
        data.locationCode = entry.locationCode;
        data.locationLabel = entry.locationLabel;
        data.languageCode = entry.languageCode;
      }
      ops.push(prisma.seoKeyword.update({ where: { id: current.id }, data }));
      report.reactivated++;
    } else {
      creations.push({
        siteId: key,
        seoSiteId: site.id,
        siteDomain: site.domain,
        query: entry.query,
        status: "TRACKED",
        tags: JSON.stringify(entry.tags),
        page: entry.page,
        locationCode: entry.locationCode,
        locationLabel: entry.locationLabel,
        languageCode: entry.languageCode,
        source: opts.source,
      });
      report.added++;
    }
  }
  if (creations.length) ops.push(prisma.seoKeyword.createMany({ data: creations }));
  // Devis : les requêtes Prisma préparées ne partent pas tant qu'elles ne sont pas attendues ; rien n'est écrit.
  if (ops.length && !opts.dryRun) await prisma.$transaction(ops);
  const notice = placeConflictNotice(conflicts);
  if (notice) report.notice = notice;
  return report;
}

/** Ajout unitaire : plein -> 409, requête trop courte ou refusée -> 400. */
export async function addSiteKeyword(siteId: string, item: KeywordItemInput, opts: { source: KeywordSource }): Promise<AddReport> {
  const report = await addSiteKeywords(siteId, [item], opts);
  if (report.tooShort) throw new HttpError(400, `Le mot-clé doit faire au moins ${QUERY_MIN} caractères.`);
  if (report.invalid.length) throw new HttpError(400, `Mot-clé, page cible, lieu ou langue invalide (mot-clé de ${QUERY_MAX} caractères au plus).`);
  if (report.overLimit.length) throw new HttpError(409, `Limite de ${MAX_SITE_KEYWORDS} mots-clés suivis atteinte : écartez-en avant d'en ajouter.`);
  return report;
}

// ─────────────────────────────────────────────────────────────
// Modification, retrait
// ─────────────────────────────────────────────────────────────

async function findSiteKeyword(siteId: string, keywordId: string): Promise<SeoKeyword> {
  const keyword = await prisma.seoKeyword.findFirst({ where: { id: keywordId, seoSiteId: siteId } });
  if (!keyword) throw new HttpError(404, "Mot-clé introuvable.");
  return keyword;
}

export async function updateSiteKeyword(siteId: string, keywordId: string, patch: KeywordPatch): Promise<SiteKeywordDto> {
  const site = await loadWritableSite(siteId);
  const keyword = await findSiteKeyword(site.id, keywordId);
  const data: Prisma.SeoKeywordUpdateInput = {};

  if (patch.status !== undefined) {
    if (patch.status === "TRACKED" && keyword.status !== "TRACKED" && (await countTracked(site.id)) >= MAX_SITE_KEYWORDS) {
      throw new HttpError(409, `Limite de ${MAX_SITE_KEYWORDS} mots-clés suivis atteinte : écartez-en avant d'en suivre un autre.`);
    }
    data.status = patch.status;
  }
  if (patch.tags !== undefined) data.tags = JSON.stringify(normalizeTags(patch.tags));
  if (patch.page !== undefined) data.page = normalizePage(patch.page);
  if (patch.locationCode !== undefined) {
    data.locationCode = validLocationCode(patch.locationCode);
    if (patch.locationCode === null && patch.locationLabel === undefined) data.locationLabel = null;
  }
  if (patch.locationLabel !== undefined) data.locationLabel = trimmedOrNull(patch.locationLabel);
  if (patch.city !== undefined) {
    // Résolue avant l'écriture ; vide = retour au lieu du site (code et libellé effacés).
    const place = await resolveCityPlace(site.country, patch.city);
    data.locationCode = place?.locationCode ?? null;
    data.locationLabel = place?.locationLabel ?? null;
  }
  if (patch.languageCode !== undefined) data.languageCode = normalizeLanguage(patch.languageCode);
  data.siteDomain = site.domain;

  return lightDto(await prisma.seoKeyword.update({ where: { id: keyword.id }, data }));
}

/** Un mot-clé du site et le lieu du site (pour savoir si le mot-clé a son propre lieu). */
export async function getSiteKeyword(siteId: string, keywordId: string): Promise<SiteKeywordDto & { siteLocationCode: number | null }> {
  const site = await loadSite(siteId);
  const keyword = await findSiteKeyword(site.id, keywordId);
  return { ...lightDto(keyword), siteLocationCode: locationCodeForCountry(site.country) ?? null };
}

/** Retrait = passage à REJECTED : l'historique des relevés est conservé, plus aucune collecte. Rien n'est supprimé. */
export async function removeSiteKeyword(siteId: string, keywordId: string): Promise<SiteKeywordDto> {
  const site = await loadWritableSite(siteId);
  const keyword = await findSiteKeyword(site.id, keywordId);
  return lightDto(await prisma.seoKeyword.update({ where: { id: keyword.id }, data: { status: "REJECTED" } }));
}

// ─────────────────────────────────────────────────────────────
// Imports
// ─────────────────────────────────────────────────────────────

/** Import d'un fichier CSV/TXT : lecture puis ajout (source « csv »). Les étiquettes communes `tags` s'ajoutent à celles du fichier. */
export async function importKeywords(
  siteId: string,
  content: string,
  filename?: string,
  opts: { tags?: string[]; city?: string | null; dryRun?: boolean } = {},
): Promise<ImportReport> {
  await loadWritableSite(siteId, "y importer des mots-clés");
  const parsed = parseKeywordImport(content, filename);
  const common = normalizeTags(opts.tags);
  const items = parsed.items.map((i) => ({ ...i, tags: mergeTags(i.tags ?? [], common), city: opts.city }));
  const report = await addSiteKeywords(siteId, items, { source: "csv", dryRun: opts.dryRun });
  return { ...report, ignored: parsed.ignored, read: parsed.items.length + parsed.ignored.length };
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Importe les requêtes les plus vues de Search Console (impressions cumulées sur `days` jours) comme mots-clés suivis.
 * Valeurs prudentes par défaut : chaque mot-clé suivi coûte des relevés payants.
 */
export async function importFromSearchConsole(
  siteId: string,
  opts: { days?: number; limit?: number; minImpressions?: number; tags?: string[]; now?: Date } = {},
): Promise<GscImportReport> {
  const site = await loadWritableSite(siteId, "y importer des mots-clés");
  const days = opts.days ?? 90;
  const limit = opts.limit ?? 50;
  const minImpressions = opts.minImpressions ?? 10;
  const now = opts.now ?? new Date();
  const from = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days)));

  const [groups, existing, tracked] = await Promise.all([
    prisma.gscQueryDay.groupBy({
      by: ["query"],
      where: { siteId: site.id, date: { gte: from } },
      _sum: { impressions: true },
      having: { impressions: { _sum: { gte: minImpressions } } },
      orderBy: { _sum: { impressions: "desc" } },
    }),
    prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, select: { query: true } }),
    countTracked(site.id),
  ]);
  const known = new Set(existing.map((k) => k.query));
  const byQuery = new Map<string, number>();
  for (const g of groups) {
    const query = normalizeQuery(g.query);
    if (query.length < QUERY_MIN || known.has(query)) continue;
    byQuery.set(query, (byQuery.get(query) ?? 0) + (g._sum.impressions ?? 0));
  }
  const candidates = [...byQuery.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const room = Math.max(0, MAX_SITE_KEYWORDS - tracked);
  const selected = candidates.slice(0, Math.min(limit, room));
  const common = normalizeTags(opts.tags);
  const report = await addSiteKeywords(
    site.id,
    selected.map(([query]) => ({ query, tags: common })),
    { source: "gsc" },
  );
  return { candidates: candidates.length, selected: selected.length, report };
}

// ─────────────────────────────────────────────────────────────
// Orphelins (mots-clés hérités sans Site)
// ─────────────────────────────────────────────────────────────

export const countOrphanKeywords = () => prisma.seoKeyword.count({ where: { seoSiteId: null } });

export async function listOrphanKeywords(): Promise<{ count: number; keywords: OrphanKeywordDto[] }> {
  const rows = await prisma.seoKeyword.findMany({ where: { seoSiteId: null }, orderBy: [{ siteId: "asc" }, { query: "asc" }] });
  return {
    count: rows.length,
    keywords: rows.map((k) => ({ id: k.id, siteId: k.siteId, siteDomain: k.siteDomain, query: k.query, status: k.status, source: k.source, createdAt: k.createdAt.toISOString() })),
  };
}

/**
 * Rattache au site les orphelins dont `siteId` vaut son UUID Umami ou son identifiant (leur `siteId` n'est pas modifié) ;
 * les relevés de positions de ces mots-clés (`SeoRankCheck.siteId` nul depuis la suppression de l'ancien site) sont repointés vers ce site.
 * Ceux dont la requête existe déjà pour le site sont sautés ; les suivis qui dépasseraient le plafond restent orphelins.
 */
export async function adoptOrphans(siteId: string): Promise<AdoptReport> {
  const site = await loadWritableSite(siteId, "y rattacher des mots-clés");
  const [orphans, mine, tracked] = await Promise.all([
    prisma.seoKeyword.findMany({ where: { seoSiteId: null, siteId: { in: attachKeys(site) } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, select: { query: true } }),
    countTracked(site.id),
  ]);
  const taken = new Set(mine.map((k) => k.query));
  let room = MAX_SITE_KEYWORDS - tracked;
  const report: AdoptReport = { adopted: 0, skipped: 0, overLimit: 0 };
  const ops: Prisma.PrismaPromise<unknown>[] = [];
  const adoptedIds: string[] = [];
  for (const orphan of orphans) {
    if (taken.has(orphan.query)) {
      report.skipped++;
      continue;
    }
    if (orphan.status === "TRACKED") {
      if (room <= 0) {
        report.overLimit++;
        continue;
      }
      room--;
    }
    taken.add(orphan.query);
    ops.push(prisma.seoKeyword.update({ where: { id: orphan.id }, data: { seoSiteId: site.id } }));
    adoptedIds.push(orphan.id);
    report.adopted++;
  }
  // Les relevés de positions des mots-clés rattachés (orphelins eux aussi depuis la suppression de l'ancien site) suivent leur mot-clé.
  if (adoptedIds.length) ops.push(prisma.seoRankCheck.updateMany({ where: { keywordId: { in: adoptedIds } }, data: { siteId: site.id } }));
  if (ops.length) await prisma.$transaction(ops);
  return report;
}

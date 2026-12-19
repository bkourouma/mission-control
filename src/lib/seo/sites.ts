import type { Prisma, Site, SiteCompetitor, SiteFolder } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { repoUrl } from "@/lib/repos";
import { deleteSiteReportsDir } from "@/lib/seo/reports/pdf/store";
import { adoptOrphans, keywordSiteKey } from "@/lib/seo/site-keywords";
import { getPurgeState, PURGE_BATCH_ROWS, PURGE_PAUSE_MS, REAL_RUNS, schedulePurge, startPurgeInBackground, type PurgeSource } from "@/lib/seo/purge";
import { normalizeDomain, resolveSiteScope, type CompetitorCreate, type SiteCreate, type SitePatch } from "@/lib/seo/sites-schemas";
import {
  MAX_COMPETITORS,
  type CompetitorDto,
  type FolderDto,
  type LinkedRepoDto,
  type SiteDetailDto,
  type SiteDto,
  type SitesListDto,
  type UmamiImportResult,
} from "@/lib/seo/sites-types";
import { listSites as listUmamiSites, type UmamiClient } from "@/lib/umami";

/**
 * Sites (projets SEO), dossiers et concurrents (F1). Côté serveur uniquement.
 * Le lien avec les anciennes données (SeoKeyword, ClaudeRun, ProjectRepo…) est `Site.umamiWebsiteId` : ce module
 * ne les lit que pour afficher le dépôt lié. Seule exception : le rattachement des mots-clés hérités sans site
 * (`adoptOrphans`, à la création d'un site et au changement de son site Umami), qui repointe `seoSiteId` et le `siteId` des
 * relevés de ces mots-clés. Le rapprochement se fait sur `SeoKeyword.siteId` (UUID Umami du site ou `Site.id`), jamais sur le domaine.
 */

/**
 * Rattache au site les mots-clés hérités qui lui correspondent. Ne bloque JAMAIS l'opération appelante : toute erreur
 * (site archivé, base occupée…) est avalée, le worker retentera de toute façon (`orphansCheck`).
 */
async function adoptOrphansQuietly(siteId: string): Promise<void> {
  try {
    await adoptOrphans(siteId);
  } catch {
    // volontairement silencieux
  }
}

// ─────────────────────────────────────────────────────────────
// Conversions
// ─────────────────────────────────────────────────────────────

function toSiteDto(s: Site): SiteDto {
  return {
    id: s.id,
    name: s.name,
    domain: s.domain,
    scope: s.scope,
    scopeValue: s.scopeValue,
    country: s.country,
    language: s.language,
    city: s.city,
    gscProperty: s.gscProperty,
    ga4PropertyId: s.ga4PropertyId,
    umamiWebsiteId: s.umamiWebsiteId,
    folderId: s.folderId,
    archived: s.archivedAt !== null,
    archivedAt: s.archivedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

const toCompetitorDto = (c: SiteCompetitor): CompetitorDto => ({ id: c.id, domain: c.domain, name: c.name });

const toFolderDto = (f: SiteFolder, siteCount: number): FolderDto => ({ id: f.id, name: f.name, position: f.position, siteCount });

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");

const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === "P2002";

type Tx = Prisma.TransactionClient;

// ─────────────────────────────────────────────────────────────
// Contrôles communs
// ─────────────────────────────────────────────────────────────

/** Un site Umami ne peut être lié qu'à un seul site. */
async function assertUmamiFree(db: Tx | typeof prisma, umamiWebsiteId: string | null | undefined, exceptSiteId?: string): Promise<void> {
  if (!umamiWebsiteId) return;
  const taken = await db.site.findFirst({ where: { umamiWebsiteId, ...(exceptSiteId ? { id: { not: exceptSiteId } } : {}) }, select: { name: true } });
  if (taken) throw new HttpError(409, `Ce site Umami est déjà lié au site « ${taken.name} ».`);
}

async function assertFolderExists(db: Tx | typeof prisma, folderId: string | null | undefined): Promise<void> {
  if (!folderId) return;
  if (!(await db.siteFolder.findUnique({ where: { id: folderId }, select: { id: true } }))) throw new HttpError(400, "Ce dossier n'existe plus.");
}

// ─────────────────────────────────────────────────────────────
// Sites
// ─────────────────────────────────────────────────────────────

export async function listSites(opts: { includeArchived?: boolean } = {}): Promise<SitesListDto> {
  const [sites, folders, counts] = await Promise.all([
    prisma.site.findMany({ where: opts.includeArchived ? {} : { archivedAt: null } }),
    prisma.siteFolder.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
    prisma.site.groupBy({ by: ["folderId"], where: { folderId: { not: null } }, _count: { _all: true } }),
  ]);
  const countOf = new Map(counts.map((c) => [c.folderId, c._count._all]));
  return {
    folders: folders.map((f) => toFolderDto(f, countOf.get(f.id) ?? 0)),
    sites: sites.map(toSiteDto).sort(byName),
  };
}

/** Dépôt relié au site : `ProjectRepo.siteId` porte `keywordSiteKey(site)` (UUID Umami s'il existe, sinon l'identifiant du Site). */
async function repoOf(site: Pick<Site, "id" | "umamiWebsiteId">): Promise<LinkedRepoDto | null> {
  const repo = await prisma.projectRepo.findUnique({ where: { siteId: keywordSiteKey(site) }, include: { project: { select: { id: true, name: true } } } });
  if (!repo) return null;
  return { id: repo.id, fullName: repo.fullName, url: repoUrl(repo.fullName), projectId: repo.project.id, projectName: repo.project.name };
}

export async function getSite(id: string): Promise<SiteDetailDto> {
  const site = await prisma.site.findUnique({ where: { id }, include: { competitors: true, folder: { select: { id: true, name: true } } } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  const purge = await getPurgeState(id);
  return {
    ...toSiteDto(site),
    competitors: site.competitors.map(toCompetitorDto).sort((a, b) => a.domain.localeCompare(b.domain)),
    folder: site.folder,
    repo: await repoOf(site),
    ...(purge.gsc || purge.ga4 ? { purging: purge } : {}),
  };
}

/** Code de la réponse 409 « domaine déjà suivi » : la demande est renvoyée avec `confirmDuplicateDomain: true` pour passer outre. */
export const DUPLICATE_DOMAIN_CODE = "duplicate_domain";

/** Fréquence d'audit d'un site créé à la main (hypothèse métier prudente : hebdomadaire plutôt que quotidienne). */
export const NEW_SITE_AUDIT_FREQUENCY = "WEEKLY" as const;

/** Site qui suit déjà ce domaine (déjà normalisé : sans protocole, sans « www. », en minuscules), archivé ou non. */
export async function findSiteByDomain(domain: string): Promise<{ id: string; name: string; archived: boolean } | null> {
  const found = await prisma.site.findFirst({ where: { domain }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, archivedAt: true } });
  return found ? { id: found.id, name: found.name, archived: found.archivedAt !== null } : null;
}

export async function createSite(input: SiteCreate): Promise<SiteDto> {
  await assertUmamiFree(prisma, input.umamiWebsiteId);
  await assertFolderExists(prisma, input.folderId);
  try {
    const site = await prisma.site.create({
      data: {
        name: input.name,
        domain: input.domain,
        scope: input.scope,
        scopeValue: input.scopeValue,
        country: input.country,
        language: input.language,
        city: input.city,
        gscProperty: input.gscProperty,
        ga4PropertyId: input.ga4PropertyId,
        umamiWebsiteId: input.umamiWebsiteId,
        folderId: input.folderId,
        // Un site neuf est audité chaque semaine (le défaut de la base, quotidien, reste celui des sites existants).
        auditSettings: { create: { frequency: NEW_SITE_AUDIT_FREQUENCY } },
      },
    });
    await adoptOrphansQuietly(site.id);
    return toSiteDto(site);
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "Ce site Umami est déjà lié à un autre site.");
    throw err;
  }
}

const GSC_PURGE_WARNING =
  "La propriété Search Console a changé : les anciennes données Search Console de ce site sont en cours de suppression, les imports reprendront ensuite depuis la nouvelle propriété.";
const GA4_PURGE_WARNING =
  "La propriété GA4 a changé : les anciennes données GA4 de ce site sont en cours de suppression, les imports reprendront ensuite depuis la nouvelle propriété.";

export async function updateSite(id: string, patch: SitePatch): Promise<SiteDetailDto> {
  const current = await prisma.site.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, "Site introuvable.");

  const data: Prisma.SiteUncheckedUpdateInput = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.country !== undefined) data.country = patch.country;
  if (patch.language !== undefined) data.language = patch.language;
  if (patch.city !== undefined) data.city = patch.city;
  if (patch.gscProperty !== undefined) data.gscProperty = patch.gscProperty;
  if (patch.ga4PropertyId !== undefined) data.ga4PropertyId = patch.ga4PropertyId;
  if (patch.umamiWebsiteId !== undefined) data.umamiWebsiteId = patch.umamiWebsiteId;
  if (patch.folderId !== undefined) data.folderId = patch.folderId;

  if (patch.domain !== undefined || patch.scope !== undefined || patch.scopeValue !== undefined) {
    const scope = patch.scope ?? current.scope;
    const shape = patch.scope !== undefined && patch.scope !== current.scope;
    const domainChanged = patch.domain !== undefined && normalizeDomain(patch.domain) !== current.domain;
    // Sans valeur de portée fournie, l'ancienne n'est reprise que si ni la portée ni le domaine ne changent :
    // sinon elle ne correspond plus (elle est alors déduite du nouveau domaine, ou redemandée).
    const scopeValue = patch.scopeValue !== undefined ? patch.scopeValue : shape || domainChanged ? "" : current.scopeValue;
    const resolved = resolveSiteScope({ domain: patch.domain ?? current.domain, scope, scopeValue });
    data.domain = resolved.domain;
    data.scope = resolved.scope;
    data.scopeValue = resolved.scopeValue;
  }

  if (patch.umamiWebsiteId !== undefined) await assertUmamiFree(prisma, patch.umamiWebsiteId, id);
  if (patch.folderId !== undefined) await assertFolderExists(prisma, patch.folderId);

  // Changement de source : seule une valeur différente de l'actuelle (après rognage) déclenche la purge. Les données
  // importées de l'ancienne propriété ne décrivent plus ce site ; on les retire pour qu'un nouveau BACKFILL reparte propre.
  const norm = (v: string | null | undefined) => (v ?? "").trim() || null;
  const gscChanged = patch.gscProperty !== undefined && norm(patch.gscProperty) !== norm(current.gscProperty);
  const ga4Changed = patch.ga4PropertyId !== undefined && norm(patch.ga4PropertyId) !== norm(current.ga4PropertyId);
  const warnings: string[] = [];
  if (gscChanged) warnings.push(GSC_PURGE_WARNING);
  // La propriété change par l'écran : les données repartent de zéro, l'ancienne propriété lue en complément n'a plus lieu d'être.
  if (gscChanged) {
    data.gscFormerProperty = null;
    data.gscCatchupFrom = null;
  }
  if (ga4Changed) warnings.push(GA4_PURGE_WARNING);

  try {
    // Transaction COURTE : mise à jour du site, suppression des journaux de collecte de la source (quelques lignes) et pose du
    // marqueur de purge. Sans leur journal, les collectes de l'ancienne propriété encore en vol n'écrivent plus rien ; le marqueur
    // interdit tout nouvel import de la source. Les gros tableaux sont vidés ensuite, hors transaction, par petits lots (purge.ts) :
    // la mise à jour reste immédiate même pour un site de plus d'un million de lignes.
    await prisma.$transaction(async (tx) => {
      await tx.site.update({ where: { id }, data });
      // La clé du site (UUID Umami sinon identifiant) a changé : le dépôt relié sous l'ancienne clé la suit, sauf si la nouvelle est déjà prise.
      const oldKey = keywordSiteKey(current);
      const newKey = keywordSiteKey({ id, umamiWebsiteId: data.umamiWebsiteId !== undefined ? (data.umamiWebsiteId as string | null) : current.umamiWebsiteId });
      if (newKey !== oldKey && !(await tx.projectRepo.findUnique({ where: { siteId: newKey }, select: { id: true } }))) {
        await tx.projectRepo.updateMany({ where: { siteId: oldKey }, data: { siteId: newKey } });
      }
      for (const [changed, source] of [
        [gscChanged, "GSC"],
        [ga4Changed, "GA4"],
      ] as const) {
        if (!changed) continue;
        await tx.seoSyncRun.deleteMany({ where: { siteId: id, source, ...REAL_RUNS } });
        await schedulePurge(tx, id, source);
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "Ce site Umami est déjà lié à un autre site.");
    throw err;
  }
  // Le site Umami a changé : des mots-clés hérités (même UUID) peuvent maintenant correspondre à ce site. Le domaine ne compte pas
  // dans le rapprochement (`siteId` seulement) : le changer ne rattache rien.
  const matchChanged = data.umamiWebsiteId !== undefined && data.umamiWebsiteId !== current.umamiWebsiteId;
  if (matchChanged && current.archivedAt === null) await adoptOrphansQuietly(id);
  const sources: PurgeSource[] = [];
  if (gscChanged) sources.push("GSC");
  if (ga4Changed) sources.push("GA4");
  if (sources.length > 0) startPurgeInBackground(id, sources); // sans attendre
  const detail = await getSite(id);
  return warnings.length > 0 ? { ...detail, warnings } : detail;
}

export async function setSiteArchived(id: string, archived: boolean): Promise<SiteDto> {
  const current = await prisma.site.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, "Site introuvable.");
  // Idempotent : déjà dans l'état demandé → on ne touche à rien (la date d'archivage d'origine est gardée).
  if ((current.archivedAt !== null) === archived) return toSiteDto(current);
  return toSiteDto(await prisma.site.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } }));
}

/**
 * Tables volumineuses vidées par lots avant la suppression du site, dans l'ordre : enfants avant parents. Liste blanche (jamais de
 * saisie). D'abord l'audit, puis les mesures journalières par page du chantier « seo-rivaliser » (passages des robots, vitesse
 * réelle) : elles partiraient aussi en cascade, mais une cascade de plusieurs centaines de milliers de lignes figerait le processus.
 */
const VIA_AUDITS = 'auditId IN (SELECT id FROM "SiteAudit" WHERE siteId = ?)';
const SITE_BATCH_TABLES: readonly { table: string; where: string }[] = [
  { table: "AuditLink", where: VIA_AUDITS },
  { table: "AuditIssue", where: VIA_AUDITS },
  { table: "AuditPage", where: VIA_AUDITS },
  { table: "PageSpeedMeasure", where: "siteId = ?" },
  { table: "SiteAudit", where: "siteId = ?" },
  { table: "SeoBotVisitDay", where: "siteId = ?" },
  { table: "SeoWebVitalDay", where: "siteId = ?" },
];

export interface DeleteSiteOptions {
  /** Lignes par lot (défaut `PURGE_BATCH_ROWS`). */
  batchRows?: number;
  /** Pause entre deux lots en ms (défaut `PURGE_PAUSE_MS`). */
  pauseMs?: number;
}

/**
 * Supprime les données volumineuses d'un site par petits lots, hors transaction (SQLite est synchrone : une cascade de plusieurs
 * millions de lignes figerait le processus). Ordre : `SITE_BATCH_TABLES`. Reprenable : chaque lot est indépendant, relancer
 * continue là où l'on s'était arrêté.
 */
async function deleteAuditDataInBatches(siteId: string, opts: DeleteSiteOptions): Promise<void> {
  const batch = Math.max(1, Math.floor(opts.batchRows ?? PURGE_BATCH_ROWS));
  const pauseMs = opts.pauseMs ?? PURGE_PAUSE_MS;
  for (const { table, where } of SITE_BATCH_TABLES) {
    for (;;) {
      const n = await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE rowid IN (SELECT rowid FROM "${table}" WHERE ${where} LIMIT ?)`, siteId, batch);
      if (n === 0) break;
      if (pauseMs >= 0) await new Promise<void>((resolve) => setTimeout(resolve, pauseMs)); // rend la main à la boucle d'événements
    }
  }
}

/**
 * Supprime le site. D'abord, hors transaction et par lots de `PURGE_BATCH_ROWS` lignes, ses données volumineuses : liens,
 * problèmes, pages, mesures PageSpeed puis audits (enfants avant parents), puis passages des robots et vitesse réelle par jour.
 * Si un lot échoue, l'erreur remonte et le site n'est PAS supprimé : rappeler `deleteSite` reprend la suppression. Ensuite la
 * suppression du site emporte en cascade (schéma) ses concurrents, ses données Search Console / GA4, son journal, ses réglages
 * d'audit, ses surcharges de contrôles, ses contrôles personnalisés et les tables du chantier « seo-rivaliser » rattachées au
 * site (annotations propres au site, questions, courbes de clics, concurrents, désaveu, visibilité IA, IndexNow, visites IA).
 * Ses mots-clés et leurs relevés de positions sont CONSERVÉS (`seoSiteId` et `SeoRankCheck.siteId` passent à null :
 * orphelins) ; ils reviennent si un site de même UUID Umami est recréé (`adoptOrphans`).
 * Un audit en file ou en cours est d'abord passé en « annulé » : le robot s'arrête entre deux pages (il relit le statut) au lieu
 * d'écrire dans des tables en cours de vidage ; s'il écrit encore une dernière page, la cascade finale l'emporte (quelques lignes).
 */
export async function deleteSite(id: string, opts: DeleteSiteOptions = {}): Promise<void> {
  if (!(await prisma.site.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(404, "Site introuvable.");
  await prisma.siteAudit.updateMany({ where: { siteId: id, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "CANCELED", finishedAt: new Date(), error: null } });
  await deleteAuditDataInBatches(id, opts);
  const { count } = await prisma.site.deleteMany({ where: { id } });
  if (count === 0) throw new HttpError(404, "Site introuvable."); // supprimé entre-temps par un autre appel
  // PDF de rapports du site : un échec disque ne doit pas faire échouer la suppression (le site n'existe plus).
  await deleteSiteReportsDir(id).catch((err) => console.error("[sites] PDF de rapports non supprimés :", (err as Error).message));
}

// ─────────────────────────────────────────────────────────────
// Dossiers
// ─────────────────────────────────────────────────────────────

async function folderDto(db: Tx | typeof prisma, folder: SiteFolder): Promise<FolderDto> {
  return toFolderDto(folder, await db.site.count({ where: { folderId: folder.id } }));
}

async function assertFolderNameFree(db: Tx | typeof prisma, name: string, exceptId?: string): Promise<void> {
  const wanted = name.trim().toLocaleLowerCase("fr");
  const all = await db.siteFolder.findMany({ select: { id: true, name: true } });
  if (all.some((f) => f.id !== exceptId && f.name.trim().toLocaleLowerCase("fr") === wanted)) throw new HttpError(409, "Un dossier porte déjà ce nom.");
}

export async function listFolders(): Promise<FolderDto[]> {
  return (await listSites({ includeArchived: true })).folders;
}

export async function createFolder(name: string): Promise<FolderDto> {
  const clean = name.trim();
  return prisma.$transaction(async (tx) => {
    await assertFolderNameFree(tx, clean);
    const last = await tx.siteFolder.aggregate({ _max: { position: true } });
    const folder = await tx.siteFolder.create({ data: { name: clean, position: (last._max.position ?? -1) + 1 } });
    return toFolderDto(folder, 0);
  });
}

export async function renameFolder(id: string, name: string): Promise<FolderDto> {
  const clean = name.trim();
  return prisma.$transaction(async (tx) => {
    if (!(await tx.siteFolder.findUnique({ where: { id }, select: { id: true } }))) throw notFound("Dossier");
    await assertFolderNameFree(tx, clean, id);
    const folder = await tx.siteFolder.update({ where: { id }, data: { name: clean } });
    return folderDto(tx, folder);
  });
}

export async function reorderFolders(ids: string[]): Promise<FolderDto[]> {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.siteFolder.findMany({ select: { id: true } });
    const known = new Set(existing.map((f) => f.id));
    if (new Set(ids).size !== ids.length || ids.length !== known.size || !ids.every((i) => known.has(i))) {
      throw new HttpError(400, "L'ordre doit contenir chaque dossier une seule fois.");
    }
    for (const [position, id] of ids.entries()) await tx.siteFolder.update({ where: { id }, data: { position } });
  });
  return listFolders();
}

export async function deleteFolder(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (!(await tx.siteFolder.findUnique({ where: { id }, select: { id: true } }))) throw notFound("Dossier");
    // Les sites du dossier passent « sans dossier » (onDelete: SetNull dans le schéma) ; on le fait aussi explicitement.
    await tx.site.updateMany({ where: { folderId: id }, data: { folderId: null } });
    await tx.siteFolder.delete({ where: { id } });
    const rest = await tx.siteFolder.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, position: true } });
    for (const [position, f] of rest.entries()) if (f.position !== position) await tx.siteFolder.update({ where: { id: f.id }, data: { position } });
  });
}

// ─────────────────────────────────────────────────────────────
// Concurrents
// ─────────────────────────────────────────────────────────────

export async function listCompetitors(siteId: string): Promise<CompetitorDto[]> {
  if (!(await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } }))) throw new HttpError(404, "Site introuvable.");
  const rows = await prisma.siteCompetitor.findMany({ where: { siteId } });
  return rows.map(toCompetitorDto).sort((a, b) => a.domain.localeCompare(b.domain));
}

export async function addCompetitor(siteId: string, input: CompetitorCreate): Promise<CompetitorDto> {
  try {
    // Contrôle et création dans la même transaction : la limite tient même si deux ajouts arrivent en même temps.
    return await prisma.$transaction(async (tx) => {
      const site = await tx.site.findUnique({ where: { id: siteId }, select: { domain: true } });
      if (!site) throw new HttpError(404, "Site introuvable.");
      if (site.domain === input.domain) throw new HttpError(400, "Ce domaine est celui du site lui-même.");
      if (await tx.siteCompetitor.findUnique({ where: { siteId_domain: { siteId, domain: input.domain } }, select: { id: true } })) {
        throw new HttpError(409, "Ce concurrent est déjà dans la liste.");
      }
      if ((await tx.siteCompetitor.count({ where: { siteId } })) >= MAX_COMPETITORS) {
        throw new HttpError(409, `Un site suit ${MAX_COMPETITORS} concurrents au plus.`);
      }
      return toCompetitorDto(await tx.siteCompetitor.create({ data: { siteId, domain: input.domain, name: input.name } }));
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "Ce concurrent est déjà dans la liste.");
    throw err;
  }
}

export async function removeCompetitor(siteId: string, competitorId: string): Promise<void> {
  const { count } = await prisma.siteCompetitor.deleteMany({ where: { id: competitorId, siteId } });
  if (count === 0) throw notFound("Concurrent");
}

// ─────────────────────────────────────────────────────────────
// Import des sites Umami
// ─────────────────────────────────────────────────────────────

/**
 * Crée un site par site Umami encore inconnu, et rattache à l'UUID Umami les sites créés à la main de même domaine.
 * Idempotent : un site Umami déjà lié n'est ni modifié ni dupliqué (archivé ou non). Une erreur Umami est propagée.
 */
export async function importUmamiSites(client: UmamiClient | null): Promise<UmamiImportResult> {
  if (!client) return { configured: false, created: [], existing: 0, linked: [], skipped: [], redirectSiteId: null };

  const umamiSites = await listUmamiSites(client); // appel réseau hors transaction

  const result = await prisma.$transaction(async (tx) => {
    const created: SiteDto[] = [];
    const linked: SiteDto[] = [];
    const skipped: string[] = [];
    let existing = 0;
    let firstExistingId: string | null = null;

    for (const w of umamiSites) {
      const known = await tx.site.findUnique({ where: { umamiWebsiteId: w.id }, select: { id: true } });
      if (known) {
        existing += 1;
        firstExistingId ??= known.id;
        continue;
      }

      const domain = normalizeDomain(w.domain ?? "") ?? normalizeDomain(w.name ?? "");
      if (!domain) {
        skipped.push(w.name || w.id);
        continue;
      }

      const manual = await tx.site.findFirst({ where: { umamiWebsiteId: null, scope: "DOMAIN", domain }, orderBy: { createdAt: "asc" } });
      if (manual) {
        linked.push(toSiteDto(await tx.site.update({ where: { id: manual.id }, data: { umamiWebsiteId: w.id } })));
        continue;
      }

      created.push(
        toSiteDto(
          await tx.site.create({
            data: { name: w.name?.trim() || domain, domain, scope: "DOMAIN", scopeValue: domain, country: "ci", language: "fr", umamiWebsiteId: w.id },
          }),
        ),
      );
    }

    return { configured: true, created, existing, linked, skipped, redirectSiteId: created[0]?.id ?? linked[0]?.id ?? firstExistingId };
  });
  // Hors transaction, comme createSite : les mots-clés hérités (et leurs relevés) de chaque site créé ou lié reviennent.
  for (const site of [...result.created, ...result.linked]) await adoptOrphansQuietly(site.id);
  return result;
}

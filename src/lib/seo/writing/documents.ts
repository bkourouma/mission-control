/**
 * Documents de rédaction : création, lecture, enregistrement automatique, versions horodatées, restauration.
 *
 * Toute requête est bornée par `siteId` : un document ou une version d'un autre site est introuvable (404),
 * sans jamais révéler qu'il existe.
 */
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { buildStructuredData, validateStructuredDataText } from "./structured-data";
import {
  countWordsInHtml,
  parseStoredBrief,
  parseStoredSources,
  type CreateDocumentRequest,
  type SaveVersionRequest,
  type UpdateDocumentRequest,
  type WritingDocStatus,
  type WritingDocType,
  type WritingDocumentDto,
  type WritingDocumentSummary,
  type WritingVersionDto,
  type WritingVersionKind,
  type WritingVersionSummary,
} from "./types";

/** Nombre maximal de versions gardées par document (la toute première est toujours conservée). */
export const MAX_VERSIONS_PER_DOCUMENT = 50;
/** Auteur des documents : l'outil n'a qu'un seul utilisateur. */
export const DOCUMENT_AUTHOR = "vous";

const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;
const INITIAL_VERSION_LABEL = "Version initiale";

interface DocumentRow {
  id: string;
  siteId: string | null;
  siteDomain: string;
  keyword: string;
  locationCode: number | null;
  languageCode: string;
  title: string;
  type: WritingDocType;
  status: WritingDocStatus;
  brief: string;
  content: string;
  sourceUrl: string | null;
  author: string;
  createdAt: Date;
  updatedAt: Date;
  // Publication (« seo-rivaliser ») : facultatifs pour les lignes simulées des tests ; null = non renseigné.
  authorName?: string | null;
  authorBio?: string | null;
  sources?: string | null;
  slug?: string | null;
  structuredData?: string | null;
  seoTitle?: string | null;
  metaDescription?: string | null;
}

interface VersionRow {
  id: string;
  documentId: string;
  kind: WritingVersionKind;
  label: string | null;
  title: string;
  content: string;
  createdAt: Date;
}

/**
 * Document stocké → DTO : brief relu avec tolérance, dates en ISO.
 * `structuredDataFindings` est calculé ici, à chaque lecture, à partir de `structuredData` enregistré (validateur de l'audit) :
 * liste vide pour un document antérieur (colonne nulle). Le JSON-LD lui-même est (re)calculé à l'écriture, pas ici.
 */
export function toDocumentDto(row: DocumentRow): WritingDocumentDto {
  const structuredDataFindings = validateStructuredDataText(row.structuredData).findings.map((f) => ({ severity: f.severity, message: f.message }));
  return {
    id: row.id,
    siteId: row.siteId,
    siteDomain: row.siteDomain,
    keyword: row.keyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    title: row.title,
    type: row.type,
    status: row.status,
    brief: parseStoredBrief(row.brief, row.keyword),
    content: row.content,
    sourceUrl: row.sourceUrl,
    author: row.author,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    authorName: row.authorName ?? null,
    authorBio: row.authorBio ?? null,
    sources: parseStoredSources(row.sources),
    slug: row.slug ?? null,
    structuredData: row.structuredData ?? null,
    seoTitle: row.seoTitle ?? null,
    metaDescription: row.metaDescription ?? null,
    structuredDataFindings,
  };
}

/**
 * JSON-LD (texte JSON) d'un document à partir de ses champs ; nom et domaine du site lus en base (repli : le domaine du document).
 * `updatedAt` : date de la modification en cours.
 */
async function computeStructuredData(
  row: Pick<DocumentRow, "siteId" | "siteDomain" | "title" | "content" | "languageCode" | "createdAt"> & {
    authorName?: string | null;
    authorBio?: string | null;
    sources?: string | null;
    seoTitle?: string | null;
    metaDescription?: string | null;
  },
  updatedAt: Date,
): Promise<string> {
  const site = row.siteId ? await prisma.site.findUnique({ where: { id: row.siteId }, select: { name: true, domain: true } }) : null;
  const data = buildStructuredData({
    title: row.title,
    seoTitle: row.seoTitle,
    metaDescription: row.metaDescription,
    authorName: row.authorName,
    authorBio: row.authorBio,
    sources: parseStoredSources(row.sources),
    html: row.content,
    createdAt: row.createdAt,
    updatedAt,
    languageCode: row.languageCode,
    site: { name: site?.name || row.siteDomain, domain: site?.domain || row.siteDomain },
  });
  return JSON.stringify(data);
}

function toVersionDto(row: VersionRow): WritingVersionDto {
  return { id: row.id, documentId: row.documentId, kind: row.kind, label: row.label, title: row.title, content: row.content, createdAt: row.createdAt.toISOString() };
}

function toVersionSummary(row: VersionRow): WritingVersionSummary {
  return {
    id: row.id,
    documentId: row.documentId,
    kind: row.kind,
    label: row.label,
    title: row.title,
    wordCount: countWordsInHtml(row.content),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Un identifiant qui n'a pas la forme d'un identifiant généré ne peut correspondre à rien : 404 propre. */
const isPlausibleId = (id: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(id);

async function findDocumentRow(siteId: string, docId: string): Promise<DocumentRow> {
  if (!isPlausibleId(docId) || !isPlausibleId(siteId)) throw notFound("Document");
  const row = await prisma.seoWritingDocument.findFirst({ where: { id: docId, siteId } });
  if (!row) throw notFound("Document");
  return row;
}

async function findVersionRow(siteId: string, docId: string, versionId: string): Promise<VersionRow> {
  await findDocumentRow(siteId, docId);
  if (!isPlausibleId(versionId)) throw notFound("Version");
  const row = await prisma.seoWritingVersion.findFirst({ where: { id: versionId, documentId: docId, document: { siteId } } });
  if (!row) throw notFound("Version");
  return row;
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

/** Documents d'un site, le plus récemment modifié d'abord. `q` cherche (sans tenir compte de la casse) dans le titre et le mot-clé. */
export async function listDocuments(
  siteId: string,
  opts: { q?: string; type?: WritingDocType; status?: WritingDocStatus; limit?: number } = {},
): Promise<WritingDocumentSummary[]> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? DEFAULT_LIST_LIMIT) || DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const q = opts.q?.trim().toLowerCase() ?? "";
  const rows = await prisma.seoWritingDocument.findMany({
    where: { siteId, ...(opts.type ? { type: opts.type } : {}), ...(opts.status ? { status: opts.status } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    // Sans recherche, la base applique la limite ; avec une recherche, le filtre se fait ici pour ignorer la casse des lettres accentuées.
    ...(q ? {} : { take: limit }),
    include: { versions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { id: true, kind: true, label: true, createdAt: true } } },
  });
  const kept = q ? rows.filter((r) => r.title.toLowerCase().includes(q) || r.keyword.toLowerCase().includes(q)).slice(0, limit) : rows;
  return kept.map((r) => {
    const last = r.versions[0];
    return {
      id: r.id,
      siteId: r.siteId,
      siteDomain: r.siteDomain,
      keyword: r.keyword,
      locationCode: r.locationCode,
      languageCode: r.languageCode,
      title: r.title,
      type: r.type,
      status: r.status,
      sourceUrl: r.sourceUrl,
      wordCount: countWordsInHtml(r.content),
      lastVersion: last ? { id: last.id, kind: last.kind, label: last.label, createdAt: last.createdAt.toISOString() } : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

/**
 * Crée un document (auteur « vous », statut brouillon, titre par défaut = mot-clé).
 * Avec un contenu non vide, la première version « Version initiale » est créée dans la même opération.
 * `authorName` / `authorBio` sont pré-remplis depuis la fiche du site (auteur par défaut) quand elle en renseigne un.
 */
export async function createDocument(
  site: { id: string; domain: string },
  input: CreateDocumentRequest,
  opts: { content?: string } = {},
): Promise<WritingDocumentDto> {
  const title = input.title?.trim() || input.keyword;
  const content = opts.content ?? "";
  // Auteur par défaut : repris de la fiche du site quand elle en a un (le document peut ensuite le changer).
  const profile = await prisma.seoWritingProfile.findUnique({ where: { siteId: site.id }, select: { authorName: true, authorBio: true } });
  const authorName = profile?.authorName?.trim() || null;
  const authorBio = profile?.authorBio?.trim() || null;
  // `structuredData` reste nul à la création (dates réelles inconnues avant l'écriture) : il est calculé au premier
  // enregistrement ; l'export le calcule à la volée en attendant.
  const row = await prisma.seoWritingDocument.create({
    data: {
      siteId: site.id,
      siteDomain: site.domain,
      keyword: input.keyword,
      locationCode: input.locationCode ?? null,
      languageCode: input.languageCode ?? "fr",
      title,
      type: input.type ?? "ARTICLE",
      status: "DRAFT",
      ...(input.brief ? { brief: JSON.stringify(input.brief) } : {}),
      content,
      sourceUrl: input.sourceUrl ?? null,
      author: DOCUMENT_AUTHOR,
      authorName,
      authorBio,
      ...(content.trim() ? { versions: { create: { kind: "MANUAL_SAVE", label: INITIAL_VERSION_LABEL, title, content } } } : {}),
    },
  });
  return toDocumentDto(row);
}

export async function getDocument(siteId: string, docId: string): Promise<WritingDocumentDto> {
  return toDocumentDto(await findDocumentRow(siteId, docId));
}

/** Champs dont dépend le JSON-LD : si l'un d'eux est modifié, `structuredData` est recalculé et enregistré avec la modification. */
const STRUCTURED_DATA_FIELDS = ["title", "content", "seoTitle", "metaDescription", "authorName", "authorBio", "sources"] as const;

async function structuredDataPatch(current: DocumentRow, input: Partial<UpdateDocumentRequest>): Promise<{ structuredData?: string }> {
  if (!STRUCTURED_DATA_FIELDS.some((field) => input[field] !== undefined)) return {};
  const merged = {
    ...current,
    title: input.title ?? current.title,
    content: input.content ?? current.content,
    authorName: input.authorName !== undefined ? input.authorName : current.authorName,
    authorBio: input.authorBio !== undefined ? input.authorBio : current.authorBio,
    seoTitle: input.seoTitle !== undefined ? input.seoTitle : current.seoTitle,
    metaDescription: input.metaDescription !== undefined ? input.metaDescription : current.metaDescription,
    sources: input.sources !== undefined ? (input.sources.length > 0 ? JSON.stringify(input.sources) : null) : current.sources,
  };
  return { structuredData: await computeStructuredData(merged, new Date()) };
}

/** Enregistrement automatique : titre, statut, brief, contenu et champs de publication, sans créer de version. */
export async function updateDocument(siteId: string, docId: string, input: UpdateDocumentRequest): Promise<WritingDocumentDto> {
  const current = await findDocumentRow(siteId, docId);
  const structuredData = await structuredDataPatch(current, input);
  const row = await prisma.seoWritingDocument.update({
    where: { id: docId },
    data: {
      ...structuredData,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.brief !== undefined ? { brief: JSON.stringify(input.brief) } : {}),
      ...(input.authorName !== undefined ? { authorName: input.authorName } : {}),
      ...(input.authorBio !== undefined ? { authorBio: input.authorBio } : {}),
      ...(input.sources !== undefined ? { sources: input.sources.length > 0 ? JSON.stringify(input.sources) : null } : {}),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
      ...(input.metaDescription !== undefined ? { metaDescription: input.metaDescription } : {}),
    },
  });
  return toDocumentDto(row);
}

/** Supprime le document et ses versions (cascade) ; les dépenses IA liées perdent seulement leur lien au document. */
export async function deleteDocument(siteId: string, docId: string): Promise<void> {
  await findDocumentRow(siteId, docId);
  await prisma.seoWritingDocument.delete({ where: { id: docId } });
}

/* -------------------------------------------------------------------------- */
/* Versions                                                                    */
/* -------------------------------------------------------------------------- */

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Garde 50 versions au plus : la toute première, la nouvelle et les plus récentes ; les plus anciennes du milieu sont supprimées. */
async function pruneVersions(tx: Tx, docId: string, keepId: string): Promise<void> {
  const rows = await tx.seoWritingVersion.findMany({ where: { documentId: docId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
  if (rows.length <= MAX_VERSIONS_PER_DOCUMENT) return;
  const ids = rows.map((r) => r.id);
  const first = ids[0];
  const others = ids.slice(1).filter((id) => id !== keepId);
  const recent = others.slice(-(MAX_VERSIONS_PER_DOCUMENT - (first === keepId ? 1 : 2)));
  const keep = new Set([first, keepId, ...recent]);
  await tx.seoWritingVersion.deleteMany({ where: { documentId: docId, id: { notIn: [...keep] } } });
}

async function writeVersion(
  siteId: string,
  docId: string,
  data: { kind: WritingVersionKind; label: string | null; title?: string; content: string },
): Promise<{ document: WritingDocumentDto; version: WritingVersionSummary }> {
  const current = await findDocumentRow(siteId, docId);
  // Le contenu (et peut-être le titre) change : le JSON-LD est recalculé avec lui.
  const structuredData = await structuredDataPatch(current, { content: data.content, ...(data.title !== undefined ? { title: data.title } : {}) });
  return prisma.$transaction(async (tx) => {
    const doc = await tx.seoWritingDocument.update({
      where: { id: docId },
      data: { content: data.content, ...(data.title !== undefined ? { title: data.title } : {}), ...structuredData },
    });
    const version = await tx.seoWritingVersion.create({
      data: { documentId: docId, kind: data.kind, label: data.label, title: doc.title, content: data.content },
    });
    await pruneVersions(tx, docId, version.id);
    return { document: toDocumentDto(doc), version: toVersionSummary(version) };
  });
}

/** Enregistre une version horodatée ; le document prend ce contenu (et ce titre s'il est fourni). */
export async function saveVersion(siteId: string, docId: string, input: SaveVersionRequest): Promise<{ document: WritingDocumentDto; version: WritingVersionSummary }> {
  return writeVersion(siteId, docId, { kind: input.kind ?? "MANUAL_SAVE", label: input.label?.trim() || null, title: input.title, content: input.content });
}

/** Historique d'un document, version la plus récente d'abord, sans contenu. */
export async function listVersions(siteId: string, docId: string): Promise<WritingVersionSummary[]> {
  await findDocumentRow(siteId, docId);
  const rows = await prisma.seoWritingVersion.findMany({ where: { documentId: docId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return rows.map(toVersionSummary);
}

export async function getVersion(siteId: string, docId: string, versionId: string): Promise<WritingVersionDto> {
  return toVersionDto(await findVersionRow(siteId, docId, versionId));
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** « JJ/MM/AAAA HH:mm UTC ». */
function formatUtc(date: Date): string {
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

/**
 * Remet le titre et le contenu d'une ancienne version dans le document et crée une nouvelle version :
 * l'historique n'est jamais réécrit. Le libellé porte la date de la version restaurée.
 */
export async function restoreVersion(siteId: string, docId: string, versionId: string): Promise<{ document: WritingDocumentDto; version: WritingVersionSummary }> {
  const source = await findVersionRow(siteId, docId, versionId);
  return writeVersion(siteId, docId, {
    kind: "MANUAL_SAVE",
    label: `Restauration du ${formatUtc(source.createdAt)}`,
    title: source.title,
    content: source.content,
  });
}

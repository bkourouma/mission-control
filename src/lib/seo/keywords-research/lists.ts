/**
 * Listes de mots-clés enregistrées (F13), stockées en base (SeoKeywordList, SeoKeywordListItem).
 * Règles : chaque fonction filtre sur `siteId` (une liste d'un autre site, ou sans site, est introuvable pour ce site) ;
 * le nom d'une liste est unique par site sans tenir compte de la casse ni des accents (contrôlé ici, car SQLite
 * traite les NULL comme distincts dans l'unicité [siteId, name]) ; les chiffres d'un élément sont figés à l'ajout.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { parseTags } from "@/lib/seo/rank-types";
import { CodedHttpError } from "./route-helpers";
import {
  MAX_LIST_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  keywordOverviewSchema,
  normalizeKeyword,
  normalizeTag,
  type AddListItemInput,
  type KeywordListDto,
  type KeywordListItemDto,
  type KeywordListSummary,
} from "./types";

/** Listes au plus par site. */
export const MAX_LISTS_PER_SITE = 100;
/** Éléments au plus par liste. */
export const MAX_ITEMS_PER_LIST = 5000;

type ListRow = Prisma.SeoKeywordListGetPayload<object>;
type ItemRow = Prisma.SeoKeywordListItemGetPayload<object>;

// ─────────────────────────────────────────────────────────────
// Outils
// ─────────────────────────────────────────────────────────────

/** Forme de comparaison d'un nom : sans casse, sans accents, espaces compressés. */
export function foldListName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function cleanName(raw: string): string {
  const name = String(raw ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
  if (!name) throw new HttpError(400, "Indiquez le nom de la liste.");
  if (name.length > MAX_LIST_NAME_LENGTH) throw new HttpError(400, `Le nom de la liste ne doit pas dépasser ${MAX_LIST_NAME_LENGTH} caractères.`);
  return name;
}

function cleanTags(raw: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const tag of raw ?? []) {
    const value = normalizeTag(String(tag)).slice(0, MAX_TAG_LENGTH).trim();
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function cleanNote(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const note = raw.trim();
  if (note.length > MAX_NOTE_LENGTH) throw new HttpError(400, `La note ne doit pas dépasser ${MAX_NOTE_LENGTH} caractères.`);
  return note || null;
}

const listWhere = (siteId: string | null, listId?: string): Prisma.SeoKeywordListWhereInput => ({ siteId, ...(listId ? { id: listId } : {}) });

function toListDto(row: ListRow, itemCount: number): KeywordListDto {
  return {
    id: row.id,
    siteId: row.siteId,
    name: row.name,
    tags: parseTags(row.tags),
    itemCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function parseData(raw: string): KeywordListItemDto["data"] {
  try {
    const json: unknown = JSON.parse(raw);
    if (!json || typeof json !== "object" || Object.keys(json).length === 0) return null;
    const parsed = keywordOverviewSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function toItemDto(row: ItemRow): KeywordListItemDto {
  return {
    id: row.id,
    listId: row.listId,
    keyword: row.keyword,
    locationCode: row.locationCode,
    locationLabel: row.locationLabel,
    languageCode: row.languageCode,
    data: parseData(row.data),
    dataAt: row.dataAt ? row.dataAt.toISOString() : null,
    tags: parseTags(row.tags),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findList(siteId: string | null, listId: string): Promise<ListRow> {
  const list = await prisma.seoKeywordList.findFirst({ where: listWhere(siteId, listId) });
  if (!list) throw notFound("Liste");
  return list;
}

async function assertNameFree(siteId: string | null, name: string, exceptId?: string): Promise<void> {
  const others = await prisma.seoKeywordList.findMany({ where: listWhere(siteId), select: { id: true, name: true } });
  const wanted = foldListName(name);
  if (others.some((o) => o.id !== exceptId && foldListName(o.name) === wanted)) {
    throw new CodedHttpError(409, "Une liste porte déjà ce nom : choisissez-en un autre.", "list_name_taken");
  }
}

const touchList = (listId: string) => prisma.seoKeywordList.update({ where: { id: listId }, data: { updatedAt: new Date() } });

// ─────────────────────────────────────────────────────────────
// Listes
// ─────────────────────────────────────────────────────────────

export async function listKeywordLists(siteId: string | null): Promise<KeywordListSummary[]> {
  const rows = await prisma.seoKeywordList.findMany({
    where: listWhere(siteId),
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    include: { _count: { select: { items: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tags: parseTags(row.tags),
    itemCount: row._count.items,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createKeywordList(siteId: string | null, input: { name: string; tags?: string[] }): Promise<KeywordListDto> {
  const name = cleanName(input.name);
  const count = await prisma.seoKeywordList.count({ where: listWhere(siteId) });
  if (count >= MAX_LISTS_PER_SITE) {
    throw new CodedHttpError(409, `Limite de ${MAX_LISTS_PER_SITE} listes atteinte : supprimez-en une avant d'en créer une autre.`, "list_full");
  }
  await assertNameFree(siteId, name);
  const row = await prisma.seoKeywordList.create({ data: { siteId, name, tags: JSON.stringify(cleanTags(input.tags)) } });
  return toListDto(row, 0);
}

export async function updateKeywordList(siteId: string | null, listId: string, input: { name?: string; tags?: string[] }): Promise<KeywordListDto> {
  const list = await findList(siteId, listId);
  const data: Prisma.SeoKeywordListUpdateInput = {};
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    await assertNameFree(siteId, name, list.id);
    data.name = name;
  }
  if (input.tags !== undefined) data.tags = JSON.stringify(cleanTags(input.tags));
  const row = await prisma.seoKeywordList.update({ where: { id: list.id }, data });
  return toListDto(row, await prisma.seoKeywordListItem.count({ where: { listId: list.id } }));
}

export async function deleteKeywordList(siteId: string | null, listId: string): Promise<void> {
  const list = await findList(siteId, listId);
  await prisma.seoKeywordList.delete({ where: { id: list.id } });
}

export async function getKeywordList(siteId: string | null, listId: string): Promise<{ list: KeywordListDto; items: KeywordListItemDto[] }> {
  const list = await findList(siteId, listId);
  const items = await prisma.seoKeywordListItem.findMany({ where: { listId: list.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return { list: toListDto(list, items.length), items: items.map(toItemDto) };
}

// ─────────────────────────────────────────────────────────────
// Éléments
// ─────────────────────────────────────────────────────────────

const itemKey = (keyword: string, locationCode: number, languageCode: string) => `${keyword}\u0000${locationCode}\u0000${languageCode}`;

export async function addListItems(
  siteId: string | null,
  listId: string,
  items: AddListItemInput[],
): Promise<{ added: number; alreadyPresent: number; items: KeywordListItemDto[] }> {
  const list = await findList(siteId, listId);
  const existing = await prisma.seoKeywordListItem.findMany({ where: { listId: list.id }, select: { keyword: true, locationCode: true, languageCode: true } });
  const seen = new Set(existing.map((e) => itemKey(e.keyword, e.locationCode, e.languageCode)));

  const toCreate: Prisma.SeoKeywordListItemCreateManyInput[] = [];
  let alreadyPresent = 0;
  for (const item of items) {
    const keyword = normalizeKeyword(item.keyword);
    if (!keyword) continue;
    const languageCode = item.languageCode.trim().toLowerCase();
    const key = itemKey(keyword, item.locationCode, languageCode);
    if (seen.has(key)) {
      alreadyPresent++;
      continue;
    }
    seen.add(key);
    const parsed = item.data ? keywordOverviewSchema.safeParse(item.data) : null;
    const collected = parsed?.success ? new Date(parsed.data.collectedAt) : null;
    toCreate.push({
      listId: list.id,
      keyword,
      locationCode: item.locationCode,
      locationLabel: item.locationLabel?.trim() || null,
      languageCode,
      data: parsed?.success ? JSON.stringify(parsed.data) : "{}",
      // Sans chiffres joints, la date reste vide : elle n'est pas celle de l'ajout.
      dataAt: parsed?.success && collected && !Number.isNaN(collected.getTime()) ? collected : null,
      tags: JSON.stringify(cleanTags(item.tags)),
      note: cleanNote(item.note),
    });
  }

  if (existing.length + toCreate.length > MAX_ITEMS_PER_LIST) {
    throw new CodedHttpError(409, `Limite de ${MAX_ITEMS_PER_LIST} mots-clés par liste atteinte : retirez-en avant d'en ajouter d'autres.`, "list_full");
  }
  if (toCreate.length === 0) return { added: 0, alreadyPresent, items: [] };

  const rows = await prisma.$transaction([...toCreate.map((data) => prisma.seoKeywordListItem.create({ data })), touchList(list.id)]);
  return { added: toCreate.length, alreadyPresent, items: rows.slice(0, toCreate.length).map((r) => toItemDto(r as ItemRow)) };
}

export async function updateListItem(
  siteId: string | null,
  listId: string,
  itemId: string,
  input: { tags?: string[]; note?: string | null },
): Promise<KeywordListItemDto> {
  const list = await findList(siteId, listId);
  const item = await prisma.seoKeywordListItem.findFirst({ where: { id: itemId, listId: list.id } });
  if (!item) throw notFound("Mot-clé");
  const data: Prisma.SeoKeywordListItemUpdateInput = {};
  if (input.tags !== undefined) data.tags = JSON.stringify(cleanTags(input.tags));
  if (input.note !== undefined) data.note = cleanNote(input.note);
  const [row] = await prisma.$transaction([prisma.seoKeywordListItem.update({ where: { id: item.id }, data }), touchList(list.id)]);
  return toItemDto(row);
}

export async function removeListItems(siteId: string | null, listId: string, itemIds: string[]): Promise<number> {
  const list = await findList(siteId, listId);
  const ids = [...new Set(itemIds.filter((id) => typeof id === "string" && id))];
  if (ids.length === 0) return 0;
  const [res] = await prisma.$transaction([prisma.seoKeywordListItem.deleteMany({ where: { listId: list.id, id: { in: ids } } }), touchList(list.id)]);
  return res.count;
}

export async function removeListItem(siteId: string | null, listId: string, itemId: string): Promise<void> {
  const removed = await removeListItems(siteId, listId, [itemId]);
  if (removed === 0) throw notFound("Mot-clé");
}

/**
 * Accès base de la liste de désaveu (`SeoDisavow`).
 *
 * Règles :
 *  - isolation par site : chaque lecture et chaque écriture filtre sur `siteId` (une entrée d'un autre site est introuvable) ;
 *  - unicité (siteId, type, value) : ajouter une entrée qui existe déjà ne crée rien et ne change que la note (si une note est fournie) ;
 *  - dates en ISO 8601.
 * Le client Prisma est injectable (tests) ; sinon le client partagé est importé à la première utilisation.
 */
import type { DisavowEntryInput, DisavowType } from "./disavow";
import type { BacklinksDb } from "./store";

/** Entrée de la liste telle que l'écran la reçoit. */
export interface DisavowEntry {
  id: string;
  type: DisavowType;
  value: string;
  note: string | null;
  /** Date d'ajout (ISO). */
  createdAt: string;
}

export interface DisavowStore {
  /** Plus récentes d'abord. */
  list(siteId: string): Promise<DisavowEntry[]>;
  /** Ajoute ; si l'entrée existe, met à jour sa note (seulement si une note est fournie). */
  add(siteId: string, entry: DisavowEntryInput): Promise<{ entry: DisavowEntry; created: boolean }>;
  /** null si l'entrée n'appartient pas au site. */
  updateNote(siteId: string, id: string, note: string | null): Promise<DisavowEntry | null>;
  /** false si l'entrée n'appartient pas au site. */
  remove(siteId: string, id: string): Promise<boolean>;
}

interface Row {
  id: string;
  type: string;
  value: string;
  note: string | null;
  createdAt: Date;
}

function toEntry(row: Row): DisavowEntry {
  return { id: row.id, type: row.type === "url" ? "url" : "domain", value: row.value, note: row.note, createdAt: row.createdAt.toISOString() };
}

export function createDisavowStore(prisma?: BacklinksDb): DisavowStore {
  let client = prisma;
  async function db(): Promise<BacklinksDb> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as BacklinksDb;
    return client;
  }

  async function list(siteId: string): Promise<DisavowEntry[]> {
    const rows = await (await db()).seoDisavow.findMany({ where: { siteId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
    return rows.map(toEntry);
  }

  async function add(siteId: string, entry: DisavowEntryInput): Promise<{ entry: DisavowEntry; created: boolean }> {
    const prismaDb = await db();
    const where = { siteId_type_value: { siteId, type: entry.type, value: entry.value } };
    const existing = await prismaDb.seoDisavow.findUnique({ where });
    if (existing) {
      if (entry.note === null || entry.note === existing.note) return { entry: toEntry(existing), created: false };
      return { entry: toEntry(await prismaDb.seoDisavow.update({ where, data: { note: entry.note } })), created: false };
    }
    const row = await prismaDb.seoDisavow.create({ data: { siteId, type: entry.type, value: entry.value, note: entry.note } });
    return { entry: toEntry(row), created: true };
  }

  async function updateNote(siteId: string, id: string, note: string | null): Promise<DisavowEntry | null> {
    const prismaDb = await db();
    const owned = await prismaDb.seoDisavow.findFirst({ where: { id, siteId } });
    if (!owned) return null;
    return toEntry(await prismaDb.seoDisavow.update({ where: { id }, data: { note } }));
  }

  async function remove(siteId: string, id: string): Promise<boolean> {
    const { count } = await (await db()).seoDisavow.deleteMany({ where: { id, siteId } });
    return count > 0;
  }

  return { list, add, updateNote, remove };
}

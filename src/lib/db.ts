import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/lib/env";

/** Taille maximale de la projection mémoire du fichier SQLite (1 Gio). */
const MMAP_SIZE_BYTES = 1_073_741_824;

/**
 * Client Prisma unique par processus. Le site web (Next.js) et le worker de synchro sont deux
 * processus qui écrivent dans le même fichier SQLite : on active le mode WAL (lecteurs et écrivain
 * ne se bloquent plus) et un délai d'attente de 10 s quand la base est momentanément occupée.
 *
 * `PRAGMA mmap_size` : SQLite lit le fichier par projection mémoire au lieu de copier chaque page. Mesuré sur le banc du rapport
 * « Trafic » (1 M de lignes Search Console, 12 mois avec comparaison) : environ 3,1 s sans, 2,2 s avec (-30 %, trois rondes
 * alternées sur la même base). Seule de la place d'adressage est réservée (1 Gio au plus), pas de mémoire. L'adaptateur
 * better-sqlite3 n'ouvre qu'une connexion par processus, la pragma vise donc bien celle qui sert les requêtes.
 */
const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

function createClient(): PrismaClient {
  const adapter = new PrismaBetterSqlite3({ url: getEnv().DATABASE_URL, timeout: 10_000 });
  const client = new PrismaClient({ adapter });
  // Le mode WAL est persistant dans le fichier ; on le (ré)affirme au démarrage de chaque processus.
  void client.$queryRawUnsafe("PRAGMA journal_mode = WAL").catch(() => {});
  void client.$queryRawUnsafe(`PRAGMA mmap_size = ${MMAP_SIZE_BYTES}`).catch(() => {});
  return client;
}

export const prisma = globalForPrisma.__prisma ?? createClient();

// En dev, le rechargement à chaud recrée les modules : on garde une seule connexion.
if (process.env.NODE_ENV !== "production") globalForPrisma.__prisma = prisma;

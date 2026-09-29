import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/lib/env";

/**
 * Client Prisma unique par processus. Le site web (Next.js) et le worker de synchro sont deux
 * processus qui écrivent dans le même fichier SQLite : on active le mode WAL (lecteurs et écrivain
 * ne se bloquent plus) et un délai d'attente de 10 s quand la base est momentanément occupée.
 */
const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

function createClient(): PrismaClient {
  const adapter = new PrismaBetterSqlite3({ url: getEnv().DATABASE_URL, timeout: 10_000 });
  const client = new PrismaClient({ adapter });
  // Le mode WAL est persistant dans le fichier ; on le (ré)affirme au démarrage de chaque processus.
  void client.$queryRawUnsafe("PRAGMA journal_mode = WAL").catch(() => {});
  return client;
}

export const prisma = globalForPrisma.__prisma ?? createClient();

// En dev, le rechargement à chaud recrée les modules : on garde une seule connexion.
if (process.env.NODE_ENV !== "production") globalForPrisma.__prisma = prisma;

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

/**
 * Agrégats Search Console par dimension et par jour (`GscQueryDay`, `GscPageDay`, `GscCountryDay`), calculés depuis `GscRow`.
 * Une seule définition (INSERT … SELECT … GROUP BY) sert à l'import (un jour à la fois, dans la transaction qui écrit `GscRow`)
 * et à la reconstruction (un site entier) : les deux donnent exactement les mêmes lignes.
 *
 * positionSum = Σ (position × impressions) ; la position moyenne d'une période = Σ positionSum / Σ impressions.
 */

type Db = Prisma.TransactionClient | typeof prisma;

/** Remplace les trois agrégats d'UN jour du site par ceux de ses lignes `GscRow` (à appeler dans la transaction du jour, après l'écriture de `GscRow`). */
export async function replaceDayAggregates(db: Db, siteId: string, date: string): Promise<void> {
  await db.$executeRaw`DELETE FROM "GscQueryDay" WHERE "siteId" = ${siteId} AND "date" = ${date}`;
  await db.$executeRaw`DELETE FROM "GscPageDay" WHERE "siteId" = ${siteId} AND "date" = ${date}`;
  await db.$executeRaw`DELETE FROM "GscCountryDay" WHERE "siteId" = ${siteId} AND "date" = ${date}`;
  await db.$executeRaw`INSERT INTO "GscQueryDay" ("siteId", "date", "query", "clicks", "impressions", "positionSum")
    SELECT "siteId", "date", "query", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
    FROM "GscRow" WHERE "siteId" = ${siteId} AND "date" = ${date} GROUP BY "query"`;
  await db.$executeRaw`INSERT INTO "GscPageDay" ("siteId", "date", "page", "clicks", "impressions", "positionSum")
    SELECT "siteId", "date", "page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
    FROM "GscRow" WHERE "siteId" = ${siteId} AND "date" = ${date} GROUP BY "page"`;
  await db.$executeRaw`INSERT INTO "GscCountryDay" ("siteId", "date", "country", "clicks", "impressions", "positionSum")
    SELECT "siteId", "date", "country", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
    FROM "GscRow" WHERE "siteId" = ${siteId} AND "date" = ${date} GROUP BY "country"`;
}

/** Reconstruit les trois agrégats d'un site depuis `GscRow` (une transaction : tout ou rien ; lignes rangées par jour : ORDER BY date, clé, 4 à 5 fois plus rapide à lire par plage de dates). Renvoie le nombre de lignes de `GscRow` lues. */
export async function rebuildGscAggregates(siteId: string): Promise<{ sourceRows: number }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`DELETE FROM "GscQueryDay" WHERE "siteId" = ${siteId}`;
      await tx.$executeRaw`DELETE FROM "GscPageDay" WHERE "siteId" = ${siteId}`;
      await tx.$executeRaw`DELETE FROM "GscCountryDay" WHERE "siteId" = ${siteId}`;
      await tx.$executeRaw`INSERT INTO "GscQueryDay" ("siteId", "date", "query", "clicks", "impressions", "positionSum")
        SELECT "siteId", "date", "query", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
        FROM "GscRow" WHERE "siteId" = ${siteId} GROUP BY "date", "query" ORDER BY "date", "query"`;
      await tx.$executeRaw`INSERT INTO "GscPageDay" ("siteId", "date", "page", "clicks", "impressions", "positionSum")
        SELECT "siteId", "date", "page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
        FROM "GscRow" WHERE "siteId" = ${siteId} GROUP BY "date", "page" ORDER BY "date", "page"`;
      await tx.$executeRaw`INSERT INTO "GscCountryDay" ("siteId", "date", "country", "clicks", "impressions", "positionSum")
        SELECT "siteId", "date", "country", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
        FROM "GscRow" WHERE "siteId" = ${siteId} GROUP BY "date", "country" ORDER BY "date", "country"`;
      return { sourceRows: await tx.gscRow.count({ where: { siteId } }) };
    },
    { timeout: 600_000, maxWait: 60_000 },
  );
}

/** Le site a-t-il des lignes `GscRow` mais aucun agrégat ? (données importées avant l'introduction des agrégats, ou agrégats purgés) */
export async function needsAggregateRebuild(siteId: string): Promise<boolean> {
  const [row, agg] = await Promise.all([
    prisma.gscRow.findFirst({ where: { siteId }, select: { id: true } }),
    prisma.gscQueryDay.findFirst({ where: { siteId }, select: { id: true } }),
  ]);
  return row !== null && agg === null;
}

/** Reconstruit les agrégats du site une fois, seulement s'ils sont vides alors que `GscRow` ne l'est pas. Renvoie true si une reconstruction a eu lieu. */
export async function ensureGscAggregates(siteId: string): Promise<boolean> {
  if (!(await needsAggregateRebuild(siteId))) return false;
  await rebuildGscAggregates(siteId);
  return true;
}

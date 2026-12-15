import type { PrismaClient } from "@/generated/prisma/client";
import { TOP10_RETENTION_JOURS } from "./types";

/**
 * Rétention du top 10 enregistré : les lignes SerpCheck écrites par la collecte (codeLieu > 0) de plus de 180 jours sont supprimées.
 * Les lignes héritées (codeLieu 0, historique Serper) ne sont JAMAIS supprimées, quel que soit leur âge.
 */

const LOT_PAR_DEFAUT = 500;

export interface OptionsPurgeTop10 {
  now: Date;
  prisma?: PrismaClient;
  /** Taille d'un lot de suppression (ids lus d'abord, puis deleteMany) pour ne pas bloquer SQLite. */
  lot?: number;
}

/** Supprime les relevés du top 10 antérieurs à `now` - 180 jours (strictement) ; renvoie leur nombre. */
export async function purgerTop10Anciens(opts: OptionsPurgeTop10): Promise<number> {
  const db = opts.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const lot = Math.max(1, Math.floor(opts.lot ?? LOT_PAR_DEFAUT));
  const limite = new Date(opts.now.getTime() - TOP10_RETENTION_JOURS * 86_400_000);
  let total = 0;
  for (;;) {
    const lignes = await db.serpCheck.findMany({ where: { codeLieu: { gt: 0 }, checkedAt: { lt: limite } }, select: { id: true }, orderBy: { id: "asc" }, take: lot });
    if (lignes.length === 0) break;
    const { count } = await db.serpCheck.deleteMany({ where: { id: { in: lignes.map((l) => l.id) } } });
    total += count;
    if (lignes.length < lot) break;
  }
  return total;
}

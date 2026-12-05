/**
 * Rétention des données de terrain : vitesse réelle (`SeoWebVitalDay`) et passages des robots (`SeoBotVisitDay`).
 * Les deux tables reçoivent des lignes par site et par jour sans jamais se vider ; la lecture ne porte que sur 90 jours,
 * 13 mois suffisent donc pour comparer une année sur l'autre. Les jours sont des textes AAAA-MM-JJ (UTC) : la comparaison
 * de texte suit l'ordre des dates.
 */
import { prisma } from "@/lib/db";

/** Durée de conservation, en mois. */
export const FIELD_RETENTION_MONTHS = 13;
/** Lignes supprimées par requête (borne la taille de la requête et la durée du verrou SQLite). */
export const FIELD_PRUNE_BATCH = 5_000;

export interface FieldPruneResult {
  webVitals: number;
  botVisits: number;
}

/** Premier jour CONSERVÉ (AAAA-MM-JJ, UTC) : le même quantième 13 mois plus tôt (ramené à la fin du mois si besoin). Plus ancien = supprimé. */
export function fieldRetentionCutoff(now: Date): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() - FIELD_RETENTION_MONTHS;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(now.getUTCDate(), lastDay))).toISOString().slice(0, 10);
}

type Table = { findMany(args: { where: { day: { lt: string } }; select: { id: true }; take: number }): Promise<{ id: number }[]>; deleteMany(args: { where: { id: { in: number[] } } }): Promise<{ count: number }> };

async function pruneTable(table: Table, cutoff: string): Promise<number> {
  let total = 0;
  for (;;) {
    const rows = await table.findMany({ where: { day: { lt: cutoff } }, select: { id: true }, take: FIELD_PRUNE_BATCH });
    if (rows.length === 0) return total;
    const { count } = await table.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    total += count;
    if (count === 0) return total; // garde-fou : ne jamais boucler sans progrès
  }
}

/** Supprime, par lots, les lignes de plus de 13 mois des deux tables ; renvoie les nombres supprimés. */
export async function pruneSeoFieldData(now: Date = new Date()): Promise<FieldPruneResult> {
  const cutoff = fieldRetentionCutoff(now);
  const webVitals = await pruneTable(prisma.seoWebVitalDay as unknown as Table, cutoff);
  const botVisits = await pruneTable(prisma.seoBotVisitDay as unknown as Table, cutoff);
  return { webVitals, botVisits };
}

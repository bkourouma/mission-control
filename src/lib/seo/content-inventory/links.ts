/** Liens internes de l'inventaire. PUR (aucun import de Prisma) : importable par les composants client. */
import type { InventoryRow } from "./types";

/** Mot-clé proposé pour optimiser la page : la première requête « à portée de main », sinon rien. */
export function inventoryKeyword(row: Pick<InventoryRow, "signals">): string | null {
  return row.signals.strikingQueries[0]?.trim() || null;
}

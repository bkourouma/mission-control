/** Types partagés de l'inventaire de contenu (page « Contenus »). PUR : importable côté client. */

export const INVENTORY_STATUSES = [
  "a-rafraichir",
  "a-fusionner",
  "a-renforcer",
  "sans-trafic",
  "performant",
  "a-surveiller",
  "non-evalue",
] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];

export const INVENTORY_STATUS_LABELS: Record<InventoryStatus, string> = {
  "a-rafraichir": "À rafraîchir",
  "a-fusionner": "À fusionner",
  "a-renforcer": "À renforcer",
  "sans-trafic": "Sans trafic",
  performant: "Performant",
  "a-surveiller": "À surveiller",
  "non-evalue": "Non évalué",
};

export interface InventoryAuditFacts {
  url: string;
  title: string | null;
  wordCount: number | null;
  depth: number | null;
  inlinks: number;
  statusCode: number | null;
  indexable: boolean;
}

export interface InventoryGscFacts {
  clicks28: number;
  impressions28: number;
  position28: number | null;
  clicks90: number;
  impressions90: number;
  position90: number | null;
  previousClicks90: number;
  /** Variation relative des clics 90 j contre les 90 j précédents (-0,42 = -42 %) ; null si le précédent est nul. */
  trend: number | null;
  declining: boolean;
}

export interface InventoryGa4Facts {
  sessions90: number;
  conversions90: number;
}

export interface InventorySignals {
  /** Requêtes « à portée de main » dont la page est la page principale. */
  strikingQueries: string[];
  /** Requêtes cannibalisées où cette page N'EST PAS la page à privilégier. */
  cannibalQueries: string[];
  /** Requêtes cannibalisées où cette page est la page à privilégier. */
  preferredFor: string[];
}

export interface InventoryRow {
  key: string;
  url: string;
  path: string;
  audit: InventoryAuditFacts | null;
  gsc: InventoryGscFacts | null;
  ga4: InventoryGa4Facts | null;
  signals: InventorySignals;
  status: InventoryStatus;
  reasons: string[];
}

export interface InventorySources {
  hasAudit: boolean;
  hasGsc: boolean;
  hasGa4: boolean;
}

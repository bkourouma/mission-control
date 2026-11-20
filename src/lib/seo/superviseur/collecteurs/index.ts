import { collecteAgent } from "./agent";
import { collecteAlertes } from "./alertes";
import { collecteAudit } from "./audit";
import { collecteBlog } from "./blog";
import { collecteBacklinks, collecteVisibiliteIa } from "./backlinks-ia";
import { collecteIdees } from "./idees";
import { collectePositions } from "./positions";
import { collecteSearchConsole } from "./search-console";
import type { Collector } from "./types";

export * from "./types";
export * from "./blog";

/** Les collecteurs du passage, dans l'ordre. Chacun lit des données déjà en base : aucun appel réseau, aucune IA. */
export const COLLECTEURS: Collector[] = [
  collecteAudit,
  collecteAlertes,
  collecteIdees,
  collecteAgent,
  collecteSearchConsole,
  collectePositions,
  collecteBlog,
  collecteBacklinks,
  collecteVisibiliteIa,
];

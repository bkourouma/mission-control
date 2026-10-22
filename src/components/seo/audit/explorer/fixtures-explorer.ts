import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { DEFAULT_EXPLORER_VIEW, type ExplorerRowView, type ExplorerView } from "./explorer-logic";

/** Maquettes typées de l'explorateur de pages, pour les tests et les démonstrations. */

export const EXPLORER_COLUMNS: ExplorerView["columns"] = ["url", "statusCode", "title", "indexable", "responseMs", "redirectChain"];

export const EXPLORER_ROWS: ExplorerRowView[] = [
  {
    id: 1,
    values: { url: "https://exemple.test/", statusCode: 200, title: "Accueil", indexable: true, responseMs: 320, redirectChain: [] },
  },
  {
    id: 2,
    values: {
      url: "https://exemple.test/ancienne",
      statusCode: 301,
      title: null,
      indexable: false,
      responseMs: 1520,
      redirectChain: [{ url: "https://exemple.test/ancienne", status: 301 }],
    },
  },
  {
    id: 3,
    values: { url: "javascript:alert(1)", statusCode: 404, title: "Page <b>cassée</b>", indexable: false, responseMs: null, redirectChain: [] },
  },
];

export const EXPLORER_FILTER: FilterGroup = { combinator: "and", children: [{ field: "statusCode", op: "gte", value: 300 }] };

export const EXPLORER_VIEW: ExplorerView = { ...DEFAULT_EXPLORER_VIEW, columns: [...EXPLORER_COLUMNS] };

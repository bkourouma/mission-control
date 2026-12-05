/** Point d'entrée du client DataForSEO (positions, Labs, métriques de mots-clés, compteur de dépense). */
export * from "./config";
export * from "./errors";
export * from "./transport";
export * from "./domain";
export * from "./spend";
export { createPrismaSpendLedger } from "./spend-prisma";
export type { PrismaLike } from "./spend-prisma";
export * from "./locations";
export { createDataForSeoClient, tryCreateDataForSeoClient } from "./client";
export type {
  DataForSeoClient,
  DataForSeoClientOptions,
  FailedSerpTask,
  PostedSerpTask,
  PostTasksResult,
  ReadySerpTask,
  SerpTaskInput,
} from "./client";
export { findOwnRank, ownedFeatures, parseSerpTask, toRankResults } from "./serp-parse";
export type { ParsedOrganic, ParsedSerp } from "./serp-parse";
export * from "./backlinks-parse";
export type {
  AnchorItem,
  BacklinkItem,
  BacklinksBilled,
  BacklinksClient,
  BacklinksList,
  BacklinksListParams,
  BacklinksStatus,
  BacklinksSummary,
  HistoryPoint,
  ReferringDomainItem,
} from "./backlinks-types";
export type {
  DomainRankOverview,
  IntersectionItem,
  KeywordMetricResult,
  RankedKeywordItem,
} from "./labs-parse";
export * from "./locations-cache";

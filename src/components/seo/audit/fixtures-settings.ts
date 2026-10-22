import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import type { AuditSettingsDto } from "@/lib/seo/audit/types-settings";
import type { AuditRunApi } from "./api";

/** DTO d'exemple pour les tests et les maquettes (aucune donnée réelle). */

export const FIXTURE_SETTINGS_DEFAULT: AuditSettingsDto = { ...DEFAULT_AUDIT_SETTINGS };

export const FIXTURE_SETTINGS_WITH_CREDENTIALS: AuditSettingsDto = { ...DEFAULT_AUDIT_SETTINGS, hasCredentials: true };

export const FIXTURE_SETTINGS_WEEKLY: AuditSettingsDto = { ...DEFAULT_AUDIT_SETTINGS, frequency: "WEEKLY", hour: 4, minute: 30, weekday: 3 };

export const FIXTURE_SETTINGS_FULL: AuditSettingsDto = {
  frequency: "WEEKLY",
  hour: 23,
  minute: 15,
  weekday: 7,
  bot: "DESKTOP",
  requestsPerSecond: 4,
  maxPages: 10_000,
  renderJs: true,
  sourceSite: true,
  sourceSitemap: true,
  sourceUrlList: true,
  urlList: ["https://exemple.com/a", "https://exemple.com/b"],
  includeRules: ["/blog/*"],
  excludeRules: ["/panier/*", "/compte/*"],
  stripParams: ["utm_source", "utm_medium"],
  hasCredentials: true,
  respectRobots: false,
  speedPages: ["https://exemple.com/offres"],
};

/** Audits d'exemple tels que renvoyés en JSON par les routes (dates en texte ISO). */
export const FIXTURE_RUN_QUEUED: AuditRunApi = {
  id: "run-q",
  status: "QUEUED",
  trigger: "MANUAL",
  queuedAt: "2026-10-20T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  pagesDiscovered: 0,
  pagesCrawled: 0,
  errorCount: 0,
  warningCount: 0,
  noticeCount: 0,
  healthScore: null,
  error: null,
  detailsPurged: false,
  progress: { pagesDiscovered: 0, pagesCrawled: 0, maxPages: 5000, percent: null },
};

export const FIXTURE_RUN_RUNNING: AuditRunApi = {
  ...FIXTURE_RUN_QUEUED,
  id: "run-r",
  status: "RUNNING",
  trigger: "SCHEDULED",
  queuedAt: "2026-10-21T02:00:00.000Z",
  startedAt: "2026-10-21T02:01:00.000Z",
  pagesDiscovered: 200,
  pagesCrawled: 84,
  progress: { pagesDiscovered: 200, pagesCrawled: 84, maxPages: 3000, percent: 42 },
};

export const FIXTURE_RUN_SUCCESS: AuditRunApi = {
  ...FIXTURE_RUN_RUNNING,
  id: "run-s",
  status: "SUCCESS",
  queuedAt: "2026-10-19T02:00:00.000Z",
  finishedAt: "2026-10-19T02:30:00.000Z",
  errorCount: 3,
  warningCount: 10,
  noticeCount: 20,
  healthScore: 87,
  progress: { pagesDiscovered: 200, pagesCrawled: 200, maxPages: 3000, percent: 100 },
};

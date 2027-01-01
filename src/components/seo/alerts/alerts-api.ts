/**
 * Accès réel aux écrans d'alertes : appels des routes d'API du site (`/api/seo/[siteId]/alertes/**`).
 *
 * Les écrans ne connaissent pas les enveloppes brutes du serveur : tout est converti ici vers les types de `api-types.ts`.
 * Les échecs sont des `ApiError` de `@/lib/api-client`, avec le message français renvoyé par le serveur
 * (par exemple le refus d'une onzième règle).
 */
import { api } from "@/lib/api-client";
import type { SeoTaskDto } from "@/lib/seo/actions/types";
import type { AlertEmailSettings, AlertEmailUpdate } from "@/lib/seo/alerts/email-logic";
import type {
  AlertRuleCreate,
  AlertRuleUpdate,
  AlertStatus,
  SeoAlertDto,
  SeoAlertRuleDto,
  SiteAlertSettings,
  SiteAlertSettingsUpdate,
} from "@/lib/seo/alerts/types";
import type { SiteKeywordsDto } from "@/lib/seo/site-keywords";
import type { AlertsApi, AlertsFilter, KeywordChoice } from "./api-types";

/** Taille de page demandée au serveur (le plafond de la route est de 200 par page). */
export const PAGE_SIZE = 200;
/**
 * Nombre de pages relues au plus pour la liste : 5 pages de 200, soit 1 000 alertes. Le serveur trie déjà (statut,
 * gravité, dernière constatation) : si le total dépasse ce plafond, on garde les plus importantes.
 */
export const MAX_PAGES = 5;

const DAY_MS = 86_400_000;

/** Date AAAA-MM-JJ (UTC) d'il y a `days` jours ; sert de borne `from` (dernière constatation). */
export function sinceDate(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
}

/** Paramètres d'URL d'une page de la liste ; les filtres absents ne sont pas envoyés. */
function listQuery(filter: AlertsFilter, page: number): string {
  const params = new URLSearchParams();
  if (filter.status) params.set("status", filter.status);
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.severity) params.set("severity", filter.severity);
  if (typeof filter.sinceDays === "number" && filter.sinceDays > 0) params.set("from", sinceDate(filter.sinceDays));
  if (filter.includeDisabled) params.set("includeDisabled", "true");
  params.set("page", String(page));
  params.set("limit", String(PAGE_SIZE));
  return params.toString();
}

interface AlertsPage {
  alerts: SeoAlertDto[];
  total: number;
  page: number;
  pageSize: number;
}

export function createRemoteAlertsApi(siteId: string): AlertsApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}`;
  const alertsUrl = `${base}/alertes`;
  const ruleUrl = (ruleId: string) => `${alertsUrl}/regles/${encodeURIComponent(ruleId)}`;

  async function trackedKeywords() {
    const data = await api<SiteKeywordsDto>(`${base}/mots-cles?status=TRACKED`);
    return data.keywords.filter((k) => k.status === "TRACKED");
  }

  return {
    demo: false,

    async listAlerts(filter = {}) {
      const first = await api<AlertsPage>(`${alertsUrl}?${listQuery(filter, 1)}`);
      const alerts = [...first.alerts];
      const pageSize = first.pageSize > 0 ? first.pageSize : PAGE_SIZE;
      const pages = Math.min(Math.ceil(first.total / pageSize), MAX_PAGES);
      for (let page = 2; page <= pages; page++) {
        const next = await api<AlertsPage>(`${alertsUrl}?${listQuery(filter, page)}`);
        alerts.push(...next.alerts);
        if (next.alerts.length === 0) break;
      }
      return alerts;
    },

    async setAlertStatus(alertId: string, status: AlertStatus) {
      const { alert } = await api<{ alert: SeoAlertDto }>(`${alertsUrl}/${encodeURIComponent(alertId)}`, { method: "PATCH", body: { status } });
      return alert;
    },

    async createTaskFromAlert(alert: SeoAlertDto) {
      const { task } = await api<{ task: SeoTaskDto; created: boolean }>(`${base}/actions/taches/depuis-alerte`, {
        method: "POST",
        body: { alertId: alert.id },
      });
      return task;
    },

    async getSettings() {
      const { settings } = await api<{ settings: SiteAlertSettings }>(`${alertsUrl}/reglages`);
      return settings;
    },

    async saveSettings(update: SiteAlertSettingsUpdate) {
      const { settings } = await api<{ settings: SiteAlertSettings }>(`${alertsUrl}/reglages`, { method: "PUT", body: update });
      return settings;
    },

    async getEmailSettings() {
      const { email } = await api<{ email: AlertEmailSettings }>(`${alertsUrl}/reglages/email`);
      return email;
    },

    async saveEmailSettings(update: AlertEmailUpdate) {
      const { email } = await api<{ email: AlertEmailSettings }>(`${alertsUrl}/reglages/email`, { method: "PUT", body: update });
      return email;
    },

    async listRules() {
      const { rules } = await api<{ rules: SeoAlertRuleDto[] }>(`${alertsUrl}/regles`);
      return rules;
    },

    async createRule(input: AlertRuleCreate) {
      const { rule } = await api<{ rule: SeoAlertRuleDto }>(`${alertsUrl}/regles`, { method: "POST", body: input });
      return rule;
    },

    async updateRule(ruleId: string, update: AlertRuleUpdate) {
      const { rule } = await api<{ rule: SeoAlertRuleDto }>(ruleUrl(ruleId), { method: "PATCH", body: update });
      return rule;
    },

    async deleteRule(ruleId: string) {
      await api<{ ok: true }>(ruleUrl(ruleId), { method: "DELETE" });
    },

    async listKeywordChoices(): Promise<KeywordChoice[]> {
      // Une requête suivie dans plusieurs lieux : le lieu propre est dit à côté, pour distinguer les lignes (`place` absent d'un ancien serveur).
      return (await trackedKeywords()).map((k) => ({ id: k.id, keyword: k.place ? `${k.query} (${k.place})` : k.query }));
    },

    async listTagChoices() {
      const tags = new Set<string>();
      for (const k of await trackedKeywords()) for (const tag of k.tags) if (tag.trim()) tags.add(tag.trim().toLowerCase());
      return [...tags].sort((a, b) => a.localeCompare(b, "fr"));
    },
  };
}

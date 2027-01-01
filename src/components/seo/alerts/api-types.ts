/**
 * Accès aux données des écrans d'alertes.
 *
 * Les écrans ne font aucun appel réseau eux-mêmes : ils reçoivent un objet `AlertsApi` (ou l'une de ses deux moitiés).
 * `alerts-demo.ts` fournit des données de démonstration typées, sans réseau ; `api-source.ts` choisit l'implémentation.
 * Les échecs sont des `ApiError` de `@/lib/api-client` (message français du serveur).
 */
import type { SeoTaskDto, TaskCreate } from "@/lib/seo/actions/types";
import type { AlertEmailSettings, AlertEmailUpdate } from "@/lib/seo/alerts/email-logic";
import type {
  AlertRuleCreate,
  AlertRuleUpdate,
  AlertSeverity,
  AlertStatus,
  SeoAlertDto,
  SeoAlertKind,
  SeoAlertRuleDto,
  SiteAlertSettings,
  SiteAlertSettingsUpdate,
} from "@/lib/seo/alerts/types";

/** Contexte d'un écran : le site. */
export interface AlertsScreenContext {
  siteId: string;
}

/** Filtres de la liste. `sinceDays` : alertes vues pour la dernière fois dans les N derniers jours ; absent ou nul = toute la période. */
export interface AlertsFilter {
  status?: AlertStatus;
  kind?: SeoAlertKind;
  severity?: AlertSeverity;
  sinceDays?: number | null;
  includeDisabled?: boolean;
}

/** Liste des alertes et actions sur une alerte. */
export interface AlertsListApi {
  /** Ordre du serveur : statut (ouvertes, vues, résolues), puis gravité (critique d'abord), puis `lastSeenAt` décroissant. */
  listAlerts(filter?: AlertsFilter): Promise<SeoAlertDto[]>;
  /** Vue, résolue à la main ou rouverte. */
  setAlertStatus(alertId: string, status: AlertStatus): Promise<SeoAlertDto>;
  /** Crée une tâche du plan d'actions à partir de l'alerte (`taskFromAlert`, origine « alert »). */
  createTaskFromAlert(alert: SeoAlertDto): Promise<SeoTaskDto>;
}

/** Un mot-clé suivi, proposé dans le formulaire d'une règle. */
export interface KeywordChoice {
  id: string;
  keyword: string;
}

/** Réglages du site et règles personnalisées. */
export interface AlertSettingsApi {
  getSettings(): Promise<SiteAlertSettings>;
  /** Mise à jour partielle ; renvoie les réglages complets enregistrés. */
  saveSettings(update: SiteAlertSettingsUpdate): Promise<SiteAlertSettings>;
  /** Alertes par e-mail du site (désactivées par défaut). */
  getEmailSettings(): Promise<AlertEmailSettings>;
  /** Mise à jour partielle ; renvoie les réglages d'e-mail complets enregistrés. */
  saveEmailSettings(update: AlertEmailUpdate): Promise<AlertEmailSettings>;
  /** Règles du site, de la plus ancienne à la plus récente (10 au plus). */
  listRules(): Promise<SeoAlertRuleDto[]>;
  createRule(input: AlertRuleCreate): Promise<SeoAlertRuleDto>;
  updateRule(ruleId: string, update: AlertRuleUpdate): Promise<SeoAlertRuleDto>;
  deleteRule(ruleId: string): Promise<void>;
  /** Mots-clés suivis du site (cible « Un mot-clé »). */
  listKeywordChoices(): Promise<KeywordChoice[]>;
  /** Étiquettes des mots-clés suivis (cible « Les mots-clés d'une étiquette »). */
  listTagChoices(): Promise<string[]>;
}

export interface AlertsApi extends AlertsListApi, AlertSettingsApi {
  /** `true` pour les données de démonstration : les écrans affichent un bandeau. */
  readonly demo: boolean;
}

/** Options communes des fabriques de démonstration. `now` rend les dates reproductibles dans les tests. */
export interface AlertsDemoOptions {
  now?: Date;
  /** Création d'une tâche (accès aux tâches de la démonstration) ; sans elle, la tâche est fabriquée sur place. */
  createTask?: (input: TaskCreate) => Promise<SeoTaskDto>;
}

/**
 * Données de démonstration de la liste des alertes : un site fictif de vélos, des alertes de tous les types, de toutes les
 * gravités et de tous les statuts, réparties sur 60 jours. Tout est en mémoire, propre à chaque instance, sans réseau.
 */
import { taskFromAlert, type SeoTaskDto } from "@/lib/seo/actions/types";
import { ApiError } from "@/lib/api-client";
import type { AlertDetail, AlertStatus, SeoAlertDto } from "@/lib/seo/alerts/types";
import type { AlertsDemoOptions, AlertsFilter, AlertsListApi } from "./api-types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const DEMO_ALERTS_SITE_ID = "demo-site";

interface Seed {
  kind: SeoAlertDto["kind"];
  severity: SeoAlertDto["severity"];
  status: AlertStatus;
  subject: string;
  title: string;
  detail: AlertDetail;
  /** Dernier constat : il y a N heures. */
  seenHoursAgo: number;
  /** Premier constat : il y a N heures (au moins aussi ancien que le dernier constat). */
  firstHoursAgo?: number;
  autoResolved?: boolean;
  /** Résolue il y a N heures (alertes résolues). */
  resolvedHoursAgo?: number;
  notified?: boolean;
}

const d = (days: number, hours = 0) => days * 24 + hours;

const SEEDS: Seed[] = [
  {
    kind: "position_drop", severity: "critical", status: "OPEN", subject: "velo route", seenHoursAgo: d(1, 4),
    title: "« velo route » perd 8 places sur mobile",
    detail: { before: 4, after: 12, device: "mobile", keyword: "velo route", page: "https://www.velos-du-nord.example/velo-route", note: "Perte de 8 places entre les deux derniers relevés hebdomadaires." },
    notified: true,
  },
  {
    kind: "position_drop_batch", severity: "warning", status: "OPEN", subject: "5 mots-clés (mobile)", seenHoursAgo: d(1, 10),
    title: "Chute groupée de 5 mots-clés sur mobile (semaine du 2026-10-19)",
    detail: {
      device: "mobile",
      weekStart: "2026-10-19",
      unit: "place",
      items: [
        { label: "velo urbain", keywordId: "demo-k1", query: "velo urbain", before: 3, after: null },
        { label: "velo electrique", keywordId: "demo-k2", query: "velo electrique", before: 5, after: null },
        { label: "pneu velo route", keywordId: "demo-k3", query: "pneu velo route", before: 4, after: 72 },
        { label: "sacoche velo", keywordId: "demo-k4", query: "sacoche velo", before: 7, after: null },
        { label: "antivol velo", keywordId: "demo-k5", query: "antivol velo", before: 6, after: 80 },
      ],
      note: "Chute groupée de 5 mots-clés sur le même relevé — anomalie probable de collecte, d'indexation ou de pénalité globale.",
    },
  },
  {
    kind: "leave_top10", severity: "warning", status: "OPEN", subject: "casque velo ville", seenHoursAgo: d(2, 6),
    title: "« casque velo ville » sort du top 10",
    detail: { before: 9, after: 14, device: "desktop", keyword: "casque velo ville", page: "https://www.velos-du-nord.example/blog/choisir-casque-velo-ville", note: "Mot-clé prioritaire : il quitte la première page de Google." },
  },
  {
    kind: "page_error", severity: "critical", status: "OPEN", subject: "/panier", seenHoursAgo: 5,
    title: "La page /panier répond par une erreur 503",
    detail: { before: 200, after: 503, page: "https://www.velos-du-nord.example/panier", note: "Erreur constatée lors de deux contrôles consécutifs." },
    firstHoursAgo: 9, notified: true,
  },
  {
    kind: "page_not_indexed", severity: "critical", status: "SEEN", subject: "https://velos-du-nord.example/", seenHoursAgo: 3,
    title: "Page d'accueil exclue de l'index Google : Explorée, actuellement non indexée",
    detail: { page: "https://velos-du-nord.example/", note: "Dernier passage du robot de Google : 16 oct. 2026. Inspection du 21 oct. 2026. Tant que la page est exclue, elle ne peut pas apparaître dans Google." },
    firstHoursAgo: d(1), notified: true,
  },
  {
    kind: "traffic_drop", severity: "warning", status: "OPEN", subject: "Clics Google", seenHoursAgo: d(4),
    title: "Les clics Google baissent de 44 % en une semaine",
    detail: { before: 320, after: 180, unit: "clic", note: "Comparaison avec la moyenne des 4 semaines précédentes." },
  },
  {
    kind: "traffic_anomaly", severity: "warning", status: "OPEN", subject: "Clics Google", seenHoursAgo: d(3, 5),
    title: "Variation inhabituelle du trafic : 62 % de clics en moins qu'un mardi habituel (1er décembre)",
    detail: { before: 210, after: 80, unit: "clic", note: "Comparaison avec la valeur habituelle (médiane) des 8 mardis précédents (Search Console)." },
  },
  {
    kind: "new_keywords", severity: "info", status: "OPEN", subject: "Dernier relevé hebdomadaire", seenHoursAgo: d(6),
    title: "3 nouveaux mots-clés entrent dans le top 10",
    detail: {
      items: [
        { label: "entretien velo electrique", before: null, after: 8 },
        { label: "pneu velo gravel", before: 14, after: 7 },
        { label: "antivol velo en u", before: null, after: 10 },
      ],
      note: "Positions moyennes dans Google, d'après la Search Console.",
    },
  },
  {
    kind: "competitor_ahead", severity: "warning", status: "SEEN", subject: "velo electrique pas cher", seenHoursAgo: d(8),
    title: "cyclomax.example passe devant vous sur « velo electrique pas cher »",
    detail: { before: 5, after: 7, device: "desktop", keyword: "velo electrique pas cher", note: "Il vous devance désormais : vous passez de la 5e à la 7e place." },
    notified: true,
  },
  {
    kind: "cannibalisation", severity: "warning", status: "OPEN", subject: "casque velo ville", seenHoursAgo: d(7),
    title: "Cannibalisation possible sur « casque velo ville » (mobile) : la page classée n'est plus /casques, position 4 vers 18",
    detail: {
      before: 4, after: 18, unit: "place", device: "mobile", keyword: "casque velo ville", page: "https://velos-demo.example/blog/choisir-casque",
      note: "Page cible : /casques. Page classée : /blog/choisir-casque, depuis la semaine du 2026-11-30. Position avant le changement : 4 ; relevés suivants : 17 (semaine du 2026-11-30), 18 (semaine du 2026-12-07). Hypothèse à vérifier : une autre page du site semble prendre la place de la page cible ; ce n'est pas une preuve de cause.",
    },
  },
  {
    kind: "new_blocking_issue", severity: "critical", status: "SEEN", subject: "Balise noindex", seenHoursAgo: d(10),
    title: "Nouveau problème bloquant : balise noindex sur des pages de catégorie",
    detail: {
      items: [
        { label: "/categorie/velos-route" },
        { label: "/categorie/velos-gravel" },
        { label: "/categorie/accessoires" },
      ],
      note: "Ces pages ne seront plus proposées par Google tant que la balise est présente.",
    },
  },
  {
    kind: "custom", severity: "warning", status: "SEEN", subject: "velo gravel", seenHoursAgo: d(13),
    title: "Règle « Gravel » : « velo gravel » perd 6 places",
    detail: { before: 6, after: 12, device: "mobile", keyword: "velo gravel", note: "Règle personnalisée : perd 5 places ou plus (mobile)." },
  },
  {
    kind: "digest", severity: "info", status: "SEEN", subject: "Relevé de la semaine précédente", seenHoursAgo: d(16),
    title: "Récapitulatif de la semaine : 12 mots-clés gagnent, 7 perdent",
    detail: {
      items: [
        { label: "Mots-clés dans le top 3", before: 18, after: 21 },
        { label: "Mots-clés dans le top 10", before: 64, after: 67 },
        { label: "Clics Google", before: 2140, after: 2395 },
      ],
    },
  },
  {
    kind: "position_drop", severity: "warning", status: "RESOLVED", subject: "velo de ville", seenHoursAgo: d(19),
    title: "« velo de ville » perd 5 places sur ordinateur",
    detail: { before: 3, after: 8, device: "desktop", keyword: "velo de ville", page: "https://www.velos-du-nord.example/blog/velo-de-ville" },
    firstHoursAgo: d(26), resolvedHoursAgo: d(17),
  },
  {
    kind: "page_error", severity: "critical", status: "RESOLVED", subject: "/blog/entretien-chaine", seenHoursAgo: d(24),
    title: "La page /blog/entretien-chaine répond par une erreur 404",
    detail: { before: 200, after: 404, page: "https://www.velos-du-nord.example/blog/entretien-chaine", note: "La page est de nouveau accessible." },
    firstHoursAgo: d(25), resolvedHoursAgo: d(23), autoResolved: true, notified: true,
  },
  {
    kind: "traffic_drop", severity: "warning", status: "RESOLVED", subject: "Clics Google", seenHoursAgo: d(33),
    title: "Les clics Google baissent de 31 % en une semaine",
    detail: { before: 410, after: 283, unit: "clic" },
    firstHoursAgo: d(36), resolvedHoursAgo: d(26), autoResolved: true,
  },
  {
    kind: "new_blocking_issue", severity: "warning", status: "RESOLVED", subject: "Redirection en boucle", seenHoursAgo: d(41),
    title: "Nouveau problème bloquant : redirection en boucle",
    detail: { items: [{ label: "/ancien-catalogue" }, { label: "/promos-2025" }], note: "Corrigé par une redirection directe vers la nouvelle page." },
    resolvedHoursAgo: d(38),
  },
  {
    kind: "leave_top10", severity: "critical", status: "RESOLVED", subject: "velo cargo", seenHoursAgo: d(48),
    title: "« velo cargo » sort du top 10",
    detail: { before: 8, after: 19, device: "mobile", keyword: "velo cargo", page: "https://www.velos-du-nord.example/blog/velo-cargo-famille" },
    firstHoursAgo: d(52), resolvedHoursAgo: d(44), autoResolved: true,
  },
  {
    kind: "competitor_ahead", severity: "info", status: "RESOLVED", subject: "location velo lille", seenHoursAgo: d(58),
    title: "pedalo-lille.example passe devant vous sur « location velo lille »",
    detail: { before: 2, after: 3, device: "mobile", keyword: "location velo lille" },
    firstHoursAgo: d(59), resolvedHoursAgo: d(55),
  },
  {
    kind: "digest", severity: "info", status: "RESOLVED", subject: "Relevé d'il y a deux mois", seenHoursAgo: d(55, 6),
    title: "Récapitulatif de la semaine : positions stables",
    detail: { items: [{ label: "Mots-clés dans le top 10", before: 61, after: 62 }], note: "Aucun mouvement notable cette semaine." },
    resolvedHoursAgo: d(54),
  },
];

/** Accès de démonstration à la liste des alertes (état en mémoire, propre à chaque instance). */
export function createDemoAlertsListApi(options: AlertsDemoOptions = {}): AlertsListApi {
  const now = options.now ?? new Date();
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR).toISOString();

  const alerts: SeoAlertDto[] = SEEDS.map((s, i) => ({
    id: `demo-alert-${String(i + 1).padStart(2, "0")}`,
    siteId: DEMO_ALERTS_SITE_ID,
    kind: s.kind,
    subject: s.subject,
    title: s.title,
    detail: s.detail,
    severity: s.severity,
    status: s.status,
    firstSeenAt: ago(Math.max(s.firstHoursAgo ?? s.seenHoursAgo, s.seenHoursAgo)),
    lastSeenAt: ago(s.seenHoursAgo),
    resolvedAt: s.status === "RESOLVED" ? ago(s.resolvedHoursAgo ?? s.seenHoursAgo) : null,
    notifiedAt: s.notified ? ago(Math.max(s.firstHoursAgo ?? s.seenHoursAgo, s.seenHoursAgo)) : null,
    autoResolved: s.autoResolved ?? false,
    ruleId: s.kind === "custom" ? "demo-rule-gravel" : null,
  }));
  let taskCount = 0;

  const copy = (a: SeoAlertDto): SeoAlertDto => ({ ...a, detail: structuredClone(a.detail) });

  return {
    async listAlerts(filter: AlertsFilter = {}) {
      const since = filter.sinceDays ? now.getTime() - filter.sinceDays * DAY : null;
      return alerts
        .filter((a) => (!filter.status || a.status === filter.status) && (!filter.kind || a.kind === filter.kind) && (!filter.severity || a.severity === filter.severity))
        .filter((a) => since === null || Date.parse(a.lastSeenAt) >= since)
        .sort((x, y) => Date.parse(y.lastSeenAt) - Date.parse(x.lastSeenAt))
        .map(copy);
    },

    async setAlertStatus(alertId, status) {
      const alert = alerts.find((a) => a.id === alertId);
      if (!alert) throw new ApiError(404, "Cette alerte n'existe plus.");
      alert.status = status;
      // Une action à la main prend la main sur le moteur : la mention « résolue automatiquement » disparaît.
      alert.autoResolved = false;
      alert.resolvedAt = status === "RESOLVED" ? now.toISOString() : null;
      return copy(alert);
    },

    async createTaskFromAlert(alert) {
      const input = taskFromAlert(alert);
      if (options.createTask) return options.createTask(input);
      taskCount += 1;
      const stamp = now.toISOString();
      const task: SeoTaskDto = {
        id: `demo-task-${taskCount}`,
        siteId: alert.siteId,
        title: input.title,
        description: input.description ?? null,
        type: input.type,
        assignee: input.assignee ?? null,
        dueDate: input.dueDate ?? null,
        priority: input.priority,
        status: input.status,
        completedAt: null,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId ?? null,
        page: input.page ?? null,
        keyword: input.keyword ?? null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      return task;
    },
  };
}

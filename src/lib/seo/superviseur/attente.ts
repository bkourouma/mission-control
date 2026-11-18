/**
 * Pourquoi les recommandations APPROUVÉES n'avancent pas : calcul PUR (aucun accès base, aucun import serveur) de la raison principale
 * et d'une raison par recommandation. Les données viennent de `src/app/api/seo/superviseur/attente/charger.ts`, le résultat est servi
 * par `GET /api/seo/superviseur/attente` et affiché par `src/components/seo/superviseur/attente-panel.tsx`.
 *
 * Aucune règle d'approbation n'est modifiée ici : on LIT l'état réel (plafonds, mode d'authentification, événements APPROVAL_SKIPPED)
 * et on le dit en clair. Si aucune cause n'est identifiable, la raison est « UNKNOWN » et l'écran le dit honnêtement.
 */

// ── Contrat JSON (partagé avec l'écran ; dates en texte ISO) ─

export const WAIT_REASON_CODES = [
  "MANUAL_APPROVAL", // approuvée à la main : l'autopilote ne la reprend jamais, seul « Relancer » la relance
  "SITE_INACTIVE", // autopilote coupé, désactivé pour le site ou dépôt non relié
  "OPEN_PRS_CAP", // plafond de pull requests ouvertes du site atteint (X sur Y)
  "AI_BUDGET_SITE", // plafond mensuel d'IA du site
  "SUBSCRIPTION_NOT_CONFIGURED", // mode abonnement requis mais jeton non configuré (aucune tâche IA lancée)
  "AI_BUDGET_GLOBAL", // plafond mensuel d'IA de l'ensemble des sites (mode courant)
  "APPROVALS_PER_DAY_CAP", // plafond d'approbations du jour
  "ALREADY_RUNNING", // une exécution (run Claude) de cette recommandation est déjà en file ou en cours
  "UNKNOWN", // aucune cause identifiable : on le dit
] as const;
export type WaitReasonCode = (typeof WAIT_REASON_CODES)[number];

/** Une raison d'attente. `label` : court, pour la ligne de la liste (« plafond de PR ouvertes atteint, 5 sur 5 ») ; `detail` : phrase complète pour le bandeau. */
export interface WaitReasonDto {
  code: WaitReasonCode;
  label: string;
  detail: string;
}

export interface WaitReasonCountDto {
  reason: WaitReasonDto;
  /** Recommandations approuvées en attente pour cette raison. */
  count: number;
}

export interface WaitSiteDto {
  siteId: string;
  siteName: string;
  /** Recommandations approuvées en attente sur ce site. */
  approved: number;
  oldestApprovedAt: string | null;
  /** Pull requests ouvertes (CODE occupant une place) et plafond du site ; null si la politique du site est illisible. */
  openPrs: number | null;
  maxOpenPrs: number | null;
  /** Raison la plus fréquente sur ce site. */
  reason: WaitReasonDto;
}

export interface WaitQueueDto {
  /** Runs Claude en file (QUEUED), tous types confondus. */
  queued: number;
  running: number;
  oldestQueuedAt: string | null;
}

export interface WaitAuthDto {
  mode: "API" | "SUBSCRIPTION";
  /** « Clé API » ou « Abonnement ». */
  modeLabel: string;
  /** `MC_CLAUDE_SUBSCRIPTION_READY` posée côté dashboard (le conteneur peut avoir son propre jeton : voir `detail`). */
  subscriptionReady: boolean;
  /** Vrai si `evaluateClaimAuth` refuse aujourd'hui une prise de run automatique. */
  blocked: boolean;
  /** Phrase du verdict quand `blocked`, sinon null. */
  message: string | null;
}

/** Réponse de `GET /api/seo/superviseur/attente`. */
export interface AttenteDto {
  generatedAt: string;
  /** Recommandations APPROUVÉES sans exécution en cours, hors tâches « à faire à la main » (EXTERNAL_MANUAL, qui n'attendent pas l'autopilote). */
  approvedWaiting: number;
  oldestApprovedAt: string | null;
  /** Raison la plus fréquente (null quand rien n'attend). */
  main: WaitReasonCountDto | null;
  /** Toutes les raisons, de la plus fréquente à la moins fréquente. */
  reasons: WaitReasonCountDto[];
  sites: WaitSiteDto[];
  /** Raison par identifiant de recommandation APPROUVÉE en attente (pour la ligne « en attente : … » de la liste). */
  byRecommendation: Record<string, WaitReasonDto>;
  queue: WaitQueueDto;
  auth: WaitAuthDto | null;
  /** Événements APPROVAL_SKIPPED des dernières 24 h. */
  skippedLast24h: number;
  /** Événements MERGE_BLOCKED des dernières 24 h. */
  mergeBlockedLast24h: number;
  /** Recommandations en PR ouverte et prêtes à fusionner (pour situer l'attente : la file avance-t-elle ailleurs ?). */
  prOpen: number;
  readyToMerge: number;
}

// ── Calcul (pur) ─────────────────────────────────────────────

export interface AttenteSiteInput {
  name: string;
  openPrs: number | null;
  maxOpenPrs: number | null;
  /** Règle autopilote : KILL_SWITCH, SITE_DISABLED, REPO_NOT_LINKED. */
  inactiveReason: string | null;
  siteSpendUsd: number | null;
  siteBudgetUsd: number | null;
  approvalsToday: number | null;
  maxApprovalsPerDay: number | null;
}

export interface AttenteInput {
  now: Date;
  /** `approvedBy` : « AUTOPILOT » si l'autopilote a approuvé (seules celles-là sont reprises), sinon null ou autre = approbation à la main. */
  approved: { id: string; siteId: string; kind: string; approvedBy: string | null; decidedAt: Date | null; updatedAt: Date }[];
  sites: Record<string, AttenteSiteInput>;
  /** null = illisible. */
  auth: {
    mode: "API" | "SUBSCRIPTION";
    subscriptionReady: boolean;
    verdict: { allowed: true } | { allowed: false; code: string; message: string };
  } | null;
  /** APPROVAL_SKIPPED des 24 dernières heures, plus récent d'abord. */
  skipEvents: { recommendationId: string | null; siteId: string | null; rule: string | null; code: string | null; createdAt: Date }[];
  queue: { queued: number; running: number; oldestQueuedAt: Date | null };
  mergeBlockedLast24h: number;
  prOpen: number;
  readyToMerge: number;
}

type ApprovedRec = AttenteInput["approved"][number];

const UNKNOWN_DETAIL =
  "Aucun plafond atteint ni refus récent n'explique l'attente. La cause n'est pas identifiée : relancez la recommandation depuis sa fiche pour obtenir le message exact.";

/** « 12,50 $ » */
function usd(n: number): string {
  return `${n.toFixed(2).replace(".", ",")} $`;
}

function openPrsReason(open: number | null, max: number | null): WaitReasonDto {
  const known = open !== null && max !== null;
  return {
    code: "OPEN_PRS_CAP",
    label: known ? `plafond de PR ouvertes atteint (${open} sur ${max})` : "plafond de PR ouvertes atteint",
    detail: known
      ? `Le site a déjà ${open} pull requests ouvertes pour un plafond de ${max} : l'autopilote n'en ouvre pas d'autre tant que certaines ne sont pas fusionnées ou fermées.`
      : "Le plafond de pull requests ouvertes du site est atteint : l'autopilote n'en ouvre pas d'autre tant que certaines ne sont pas fusionnées ou fermées.",
  };
}

function siteBudgetReason(spend: number | null, budget: number | null): WaitReasonDto {
  const known = spend !== null && budget !== null;
  return {
    code: "AI_BUDGET_SITE",
    label: known ? `budget IA du site atteint (${usd(spend)} sur ${usd(budget)})` : "budget IA du site atteint",
    detail: known
      ? `Le site a dépensé ${usd(spend)} d'IA ce mois-ci pour un plafond de ${usd(budget)} : les tâches IA automatiques du site sont suspendues jusqu'au mois prochain.`
      : "Le plafond mensuel d'IA du site est atteint : les tâches IA automatiques du site sont suspendues jusqu'au mois prochain.",
  };
}

function globalBudgetReason(detail?: string): WaitReasonDto {
  return {
    code: "AI_BUDGET_GLOBAL",
    label: "budget IA mensuel atteint",
    detail: detail ?? "Le plafond mensuel d'IA de l'ensemble des sites est atteint : les tâches IA automatiques sont suspendues jusqu'au mois prochain.",
  };
}

function inactiveReason(rule: string): WaitReasonDto {
  const label =
    rule === "KILL_SWITCH" ? "autopilote coupé" : rule === "SITE_DISABLED" ? "autopilote coupé pour ce site" : rule === "REPO_NOT_LINKED" ? "dépôt non relié" : "autopilote inactif";
  const detail =
    rule === "KILL_SWITCH"
      ? "L'autopilote est coupé pour tous les sites : aucune recommandation approuvée n'est reprise tant qu'il n'est pas réactivé."
      : rule === "SITE_DISABLED"
        ? "L'autopilote est désactivé pour ce site : ses recommandations approuvées ne sont pas reprises tant qu'il n'est pas réactivé."
        : rule === "REPO_NOT_LINKED"
          ? "Aucun dépôt n'est relié à ce site : l'autopilote ne peut pas reprendre ses recommandations approuvées."
          : "L'autopilote est inactif pour ce site : ses recommandations approuvées ne sont pas reprises.";
  return { code: "SITE_INACTIVE", label, detail };
}

function approvalsReason(site: AttenteSiteInput | undefined): WaitReasonDto {
  const known = site !== undefined && site.approvalsToday !== null && site.maxApprovalsPerDay !== null;
  return {
    code: "APPROVALS_PER_DAY_CAP",
    label: known ? `plafond d'approbations du jour atteint (${site.approvalsToday} sur ${site.maxApprovalsPerDay})` : "plafond d'approbations du jour atteint",
    detail: "Le plafond d'approbations automatiques du jour est atteint pour ce site : la reprise se fera à partir de demain.",
  };
}

/** Raison d'une recommandation APPROUVÉE : première règle qui s'applique (état réel d'abord, événements en repli). */
export function waitReasonOfRecommendation(rec: ApprovedRec, input: AttenteInput): WaitReasonDto {
  const site = input.sites[rec.siteId];

  // 0. approbation à la main : l'autopilote ne reprend que les approbations qu'il a faites lui-même (approbation.ts, reprise des « stuck »)
  if (rec.approvedBy !== "AUTOPILOT") {
    return {
      code: "MANUAL_APPROVAL",
      label: "approuvée à la main : à relancer depuis la fiche",
      detail: "Cette recommandation a été approuvée à la main : l'autopilote ne la reprend pas tout seul. Relancez-la depuis sa fiche (bouton « Relancer »).",
    };
  }
  // Ordre de la reprise automatique (approbation.ts) : site inactif, plafond de PR (CODE), budget du site, abonnement, budget global.
  // b. site inactif
  if (site?.inactiveReason) return inactiveReason(site.inactiveReason);
  // d. plafond de PR (type CODE seulement)
  if (rec.kind === "CODE" && site && site.openPrs !== null && site.maxOpenPrs !== null && site.openPrs >= site.maxOpenPrs) {
    return openPrsReason(site.openPrs, site.maxOpenPrs);
  }
  // c. budget du site
  if (site && site.siteSpendUsd !== null && site.siteBudgetUsd !== null && site.siteSpendUsd >= site.siteBudgetUsd) {
    return siteBudgetReason(site.siteSpendUsd, site.siteBudgetUsd);
  }
  // a. abonnement non configuré, puis budget global
  const verdict = input.auth?.verdict;
  if (verdict && !verdict.allowed) {
    if (verdict.code === "SUBSCRIPTION_NOT_CONFIGURED") {
      return { code: "SUBSCRIPTION_NOT_CONFIGURED", label: "abonnement Claude non configuré", detail: verdict.message };
    }
    if (verdict.code === "BUDGET_REACHED") return globalBudgetReason(verdict.message);
  }
  // e. dernier événement propre à la recommandation
  const own = input.skipEvents.find((e) => e.recommendationId === rec.id);
  if (own) {
    if (own.code === "DEJA_EN_COURS") {
      return {
        code: "ALREADY_RUNNING",
        label: "exécution déjà en cours pour cette recommandation",
        detail:
          "Le run Claude précédent de cette recommandation est encore en file ou en cours. L'autopilote n'essaie de la reprendre qu'une fois par jour : le moment de la reprise n'est pas garanti.",
      };
    }
    if (own.rule === "CAP_OPEN_PRS") return openPrsReason(site?.openPrs ?? null, site?.maxOpenPrs ?? null);
    if (own.rule === "CAP_SITE_BUDGET") return siteBudgetReason(site?.siteSpendUsd ?? null, site?.siteBudgetUsd ?? null);
    if (own.rule === "CAP_GLOBAL_BUDGET") return globalBudgetReason();
    if (own.rule === "CAP_APPROVALS_PER_DAY") return approvalsReason(site);
  }
  // f. événement de site (budgets seulement)
  const siteEvent = input.skipEvents.find(
    (e) => e.recommendationId === null && e.siteId === rec.siteId && (e.rule === "CAP_SITE_BUDGET" || e.rule === "CAP_GLOBAL_BUDGET"),
  );
  if (siteEvent) {
    return siteEvent.rule === "CAP_SITE_BUDGET" ? siteBudgetReason(site?.siteSpendUsd ?? null, site?.siteBudgetUsd ?? null) : globalBudgetReason();
  }
  // g. inconnu
  return { code: "UNKNOWN", label: "raison non déterminée", detail: UNKNOWN_DETAIL };
}

function tally(reasons: WaitReasonDto[]): WaitReasonCountDto[] {
  const map = new Map<string, WaitReasonCountDto>();
  for (const reason of reasons) {
    const key = `${reason.code}\u0000${reason.label}`;
    const cur = map.get(key);
    if (cur) cur.count += 1;
    else map.set(key, { reason, count: 1 });
  }
  const rank = (c: WaitReasonCode) => WAIT_REASON_CODES.indexOf(c);
  return [...map.values()].sort((a, b) => b.count - a.count || rank(a.reason.code) - rank(b.reason.code) || a.reason.label.localeCompare(b.reason.label, "fr"));
}

export function computeAttente(rawInput: AttenteInput): AttenteDto {
  // Les tâches « à faire à la main » n'attendent pas l'autopilote : elles ne comptent pas parmi les approuvées en attente.
  const input: AttenteInput = { ...rawInput, approved: rawInput.approved.filter((r) => r.kind !== "EXTERNAL_MANUAL") };
  const byRecommendation: Record<string, WaitReasonDto> = {};
  const perSite = new Map<string, { reasons: WaitReasonDto[]; oldest: number }>();
  let oldest: number | null = null;

  for (const rec of input.approved) {
    const reason = waitReasonOfRecommendation(rec, input);
    byRecommendation[rec.id] = reason;
    const t = (rec.decidedAt ?? rec.updatedAt).getTime();
    oldest = oldest === null || t < oldest ? t : oldest;
    const s = perSite.get(rec.siteId) ?? { reasons: [], oldest: t };
    s.reasons.push(reason);
    s.oldest = Math.min(s.oldest, t);
    perSite.set(rec.siteId, s);
  }

  const reasons = tally(input.approved.map((rec) => byRecommendation[rec.id]));

  const sites: WaitSiteDto[] = [...perSite.entries()]
    .map(([siteId, s]) => {
      const info = input.sites[siteId];
      return {
        siteId,
        siteName: info?.name ?? siteId,
        approved: s.reasons.length,
        oldestApprovedAt: new Date(s.oldest).toISOString(),
        openPrs: info?.openPrs ?? null,
        maxOpenPrs: info?.maxOpenPrs ?? null,
        reason: tally(s.reasons)[0].reason,
      };
    })
    .sort((a, b) => b.approved - a.approved || a.siteName.localeCompare(b.siteName, "fr"));

  const auth: WaitAuthDto | null = input.auth
    ? {
        mode: input.auth.mode,
        modeLabel: input.auth.mode === "API" ? "Clé API" : "Abonnement",
        subscriptionReady: input.auth.subscriptionReady,
        blocked: !input.auth.verdict.allowed,
        message: input.auth.verdict.allowed ? null : input.auth.verdict.message,
      }
    : null;

  return {
    generatedAt: input.now.toISOString(),
    approvedWaiting: input.approved.length,
    oldestApprovedAt: oldest === null ? null : new Date(oldest).toISOString(),
    main: reasons[0] ?? null,
    reasons,
    sites,
    byRecommendation,
    queue: {
      queued: input.queue.queued,
      running: input.queue.running,
      oldestQueuedAt: input.queue.oldestQueuedAt ? input.queue.oldestQueuedAt.toISOString() : null,
    },
    auth,
    skippedLast24h: input.skipEvents.length,
    mergeBlockedLast24h: input.mergeBlockedLast24h,
    prOpen: input.prOpen,
    readyToMerge: input.readyToMerge,
  };
}

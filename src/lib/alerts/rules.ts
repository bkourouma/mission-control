import { activeProjects, composeProjectsDigest } from "@/lib/digest";
import { truncate } from "@/lib/email/text";
import { ymd } from "@/lib/kanban";
import { activityOf, commitTitle, shortRepoName, STALE_AFTER_DAYS } from "@/lib/repos";
import type { ProjectSummaryDto } from "@/lib/types";

/** Règles d'alerte pures (heures calmes, rédaction des messages, regroupement) : testables sans base ni réseau. */

export type AlertKind =
  | "email"
  | "card-blocked"
  | "card-overdue"
  | "task-error"
  | "vps-offline"
  | "repo-ci"
  | "project-stale"
  | "card-due-soon"
  | "youtube"
  | "youtube-weekly"
  | "seo"
  | "digest"
  | "seo-autopilot"
  | "seo-autopilot-weekly";

export interface PendingAlert {
  /** Clé unique de la situation : une même clé n'est jamais envoyée deux fois. */
  key: string;
  kind: AlertKind;
  text: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isValidTime = (v: string) => HHMM.test(v);

const minutes = (hhmm: string) => {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

const DAY_MS = 86_400_000;

/**
 * Heures calmes, heure LOCALE du serveur (fuseau `TZ`). Gère les plages qui passent minuit (22:00 → 07:00).
 * Début = fin signifie « pas de plage ».
 */
export function inQuietHours(now: Date, start: string, end: string): boolean {
  const s = minutes(start);
  const e = minutes(end);
  if (s === e) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return s < e ? t >= s && t < e : t >= s || t < e;
}

// ── Calendrier ────────────────────────────────────────────────

/** Semaine ISO 8601 du jour LOCAL de `d`, au format « 2026-W41 » (lundi = premier jour ; la semaine 1 contient le premier jeudi). */
export function isoWeekKey(d: Date): string {
  const day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const weekday = new Date(day).getUTCDay() || 7; // lundi = 1 … dimanche = 7
  const thursday = new Date(day + (4 - weekday) * DAY_MS); // le jeudi de la même semaine donne l'année ISO
  const week = Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / DAY_MS + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Jour calendaire local de DEMAIN, « AAAA-MM-JJ » (comme `ymd`, `isOverdue`… du Kanban). */
export function tomorrowYmd(now: Date): string {
  return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

const frDate = (day: string) => day.split("-").reverse().join("/");

// ── Rédaction des messages ────────────────────────────────────

const link = (appUrl: string, path: string) => `${appUrl.replace(/\/+$/, "")}${path}`;

export function emailAlert(o: { id: string; priority: "HIGH" | "URGENT"; from: string; subject: string; summary: string; account: string; appUrl: string }): PendingAlert {
  const head = o.priority === "URGENT" ? "🔴 Email URGENT" : "🟠 Email important";
  return {
    key: `email:${o.id}`,
    kind: "email",
    text: `${head} — ${truncate(o.from, 40)}\n« ${truncate(o.subject, 90)} »\n${truncate(o.summary, 140)}\n(${o.account}) ${link(o.appUrl, `/inbox?open=${o.id}`)}`,
  };
}

export function cardBlockedAlert(o: { id: string; title: string; project: string; blocker: string | null; appUrl: string; projectId: string }): PendingAlert {
  return {
    key: `card-blocked:${o.id}:${o.blocker ?? ""}`,
    kind: "card-blocked",
    text: `🚧 Tâche bloquée — « ${truncate(o.title, 80)} » (${truncate(o.project, 40)})${o.blocker ? `\nMotif : ${truncate(o.blocker, 140)}` : ""}\n${link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

export function cardOverdueAlert(o: { id: string; title: string; project: string; dueDay: string; appUrl: string; projectId: string }): PendingAlert {
  return {
    key: `card-overdue:${o.id}:${o.dueDay}`,
    kind: "card-overdue",
    text: `⏰ Tâche en retard — « ${truncate(o.title, 80)} » (${truncate(o.project, 40)}), échéance ${frDate(o.dueDay)}\n${link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

export function taskErrorAlert(o: { id: string; name: string; message: string | null }): PendingAlert {
  return { key: `task-error:${o.id}`, kind: "task-error", text: `❌ OpenClaw — échec : ${truncate(o.name, 80)}${o.message ? `\n${truncate(o.message, 160)}` : ""}` };
}

export function vpsOfflineAlert(o: { heartbeatId: string; silentMinutes: number }): PendingAlert {
  return { key: `vps-offline:${o.heartbeatId}`, kind: "vps-offline", text: `📴 VPS hors ligne — aucun signe de vie depuis ${o.silentMinutes} min` };
}

/** Veille d'échéance : `dueDay` est le jour de l'échéance (« demain »), il fait partie de la clé. */
export function cardDueSoonAlert(o: { id: string; title: string; project: string; dueDay: string; appUrl: string; projectId: string }): PendingAlert {
  return {
    key: `card-due-soon:${o.id}:${o.dueDay}`,
    kind: "card-due-soon",
    text: `📅 Échéance demain — « ${truncate(o.title, 80)} » (${truncate(o.project, 40)}), ${frDate(o.dueDay)}\n${link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

/** CI en échec : une alerte par ÉCHEC (clé = exécution CI, à défaut le commit), pas à chaque passage du relevé. */
export function repoCiFailedAlert(o: {
  repoId: string;
  repo: string;
  project: string;
  projectId: string;
  commitMessage: string | null;
  commitSha: string | null;
  ciUrl: string | null;
  appUrl: string;
}): PendingAlert {
  const msg = o.commitMessage ? commitTitle(o.commitMessage, 120) : "";
  return {
    key: `repo-ci:${o.repoId}:${o.ciUrl ?? o.commitSha ?? "inconnu"}`,
    kind: "repo-ci",
    text: `🔴 CI en échec — ${truncate(o.project, 40)} · ${truncate(shortRepoName(o.repo), 40)}${msg ? `\n« ${truncate(msg, 100)} »` : ""}\n${o.ciUrl ?? link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

/** Projet sans commit : au plus une alerte par semaine ISO et par projet. */
export function projectStaleAlert(o: { projectId: string; project: string; days: number; commitMessage: string | null; week: string; appUrl: string }): PendingAlert {
  const msg = o.commitMessage ? commitTitle(o.commitMessage, 120) : "";
  return {
    key: `project-stale:${o.projectId}:${o.week}`,
    kind: "project-stale",
    text: `💤 Sans activité — ${truncate(o.project, 40)} : aucun commit depuis ${o.days} j${msg ? `\nDernier : « ${truncate(msg, 100)} »` : ""}\n${link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

// ── Règles « code » et résumé, pures sur les projets ──────────

/**
 * CI en échec sur un dépôt d'un projet actif (hors démo) dont le relevé (`syncedAt`) date d'après `since`
 * (= activation, au plus 12 h en arrière).
 */
export function ciFailedAlerts(projects: readonly ProjectSummaryDto[], o: { since: Date; appUrl: string }): PendingAlert[] {
  const out: PendingAlert[] = [];
  for (const p of activeProjects(projects)) {
    for (const r of p.repos) {
      if (r.ci?.status !== "FAILURE" || !r.syncedAt || new Date(r.syncedAt) < o.since) continue;
      out.push(repoCiFailedAlert({ repoId: r.id, repo: r.fullName, project: p.name, projectId: p.id, commitMessage: r.lastCommit?.message ?? null, commitSha: r.lastCommit?.sha ?? null, ciUrl: r.ci.url, appUrl: o.appUrl }));
    }
  }
  return out;
}

/**
 * Projet actif (hors démo) dont les dépôts ont été relevés mais dont le dernier commit date de plus de STALE_AFTER_DAYS jours.
 * « Depuis l'activation » : seuls les projets devenus inactifs APRÈS l'activation comptent (ceux qui l'étaient déjà
 * figurent dans le résumé du matin, sans alerte). Rappel hebdomadaire tant que ça dure (clé = semaine ISO).
 */
export function staleAlerts(projects: readonly ProjectSummaryDto[], o: { now: Date; enabledSince: Date | null; appUrl: string }): PendingAlert[] {
  const out: PendingAlert[] = [];
  for (const p of activeProjects(projects)) {
    if (!p.repos.some((r) => r.syncedAt) || !p.lastCommitAt || activityOf(p.lastCommitAt, o.now) !== "stale") continue;
    const lastAt = new Date(p.lastCommitAt);
    if (o.enabledSince && lastAt.getTime() + STALE_AFTER_DAYS * DAY_MS < o.enabledSince.getTime()) continue;
    const latest = p.repos.filter((r) => r.lastCommit).sort((a, b) => (b.lastCommit?.at ?? "").localeCompare(a.lastCommit?.at ?? ""))[0];
    out.push(
      projectStaleAlert({
        projectId: p.id,
        project: p.name,
        days: Math.floor((o.now.getTime() - lastAt.getTime()) / DAY_MS),
        commitMessage: latest?.lastCommit?.message ?? null,
        week: isoWeekKey(o.now),
        appUrl: o.appUrl,
      }),
    );
  }
  return out;
}

export interface DueCard {
  id: string;
  title: string;
  status: string;
  /** Échéance enregistrée à minuit UTC (jour calendaire, sans heure). */
  dueDate: Date | null;
  projectId: string;
  project: string;
}

/** Rappel de la veille : cartes non terminées dont l'échéance est DEMAIN (jour calendaire local). */
export function dueSoonAlerts(cards: readonly DueCard[], o: { now: Date; appUrl: string }): PendingAlert[] {
  const tomorrow = tomorrowYmd(o.now);
  return cards
    .filter((c) => c.status !== "DONE" && c.dueDate?.toISOString().slice(0, 10) === tomorrow)
    .map((c) => cardDueSoonAlert({ id: c.id, title: c.title, project: c.project, dueDay: tomorrow, appUrl: o.appUrl, projectId: c.projectId }));
}

/** Instant du résumé du jour : aujourd'hui à `digestTime` (heure locale du serveur). */
export function digestDueAt(now: Date, digestTime: string): Date {
  const m = minutes(digestTime);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(m / 60), m % 60);
}

const DIGEST_WINDOW_MS = 12 * 3_600_000;

/**
 * Le résumé du jour est-il à envoyer ? Oui à partir de `digestTime`, jusqu'à 12 h plus tard et jamais au-delà de la
 * journée : on ne rattrape PAS la veille (la clé du jour change à minuit). Pas de résumé dont l'heure précède l'activation.
 */
export function isDigestDue(now: Date, digestTime: string, enabledSince: Date | null): boolean {
  const due = digestDueAt(now, digestTime);
  if (now.getTime() < due.getTime() || now.getTime() - due.getTime() >= DIGEST_WINDOW_MS) return false;
  return !enabledSince || due.getTime() >= enabledSince.getTime();
}

/** Résumé du matin : null s'il n'est pas l'heure, ou s'il n'y a aucun projet actif (hors démo). Clé = jour local. */
export function morningDigestAlert(projects: ProjectSummaryDto[], o: { now: Date; appUrl: string; digestTime: string; enabledSince: Date | null }): PendingAlert | null {
  if (!isDigestDue(o.now, o.digestTime, o.enabledSince) || !activeProjects(projects).length) return null;
  return {
    key: `digest:${ymd(o.now)}`,
    kind: "digest",
    text: composeProjectsDigest(projects, { now: o.now, appUrl: o.appUrl, title: "☀️ Bonjour — le point du matin" }),
  };
}

// ── Regroupement ──────────────────────────────────────────────

const MAX_LINES = 8;
const MAX_CHARS = 1500;
const MAX_CHARS_WITH_DIGEST = 3500;

/** Sections du message groupé, dans l'ordre d'affichage. Un `kind` absent d'ici va dans la dernière section. */
const SECTIONS: { title: string; kinds: readonly AlertKind[] }[] = [
  { title: "🚨 Urgent", kinds: ["email", "card-blocked", "card-overdue", "task-error", "vps-offline"] },
  { title: "💻 Code", kinds: ["repo-ci", "project-stale"] },
  { title: "📺 YouTube", kinds: ["youtube"] },
  { title: "🔎 SEO", kinds: ["seo"] },
  { title: "🤖 Autopilote SEO", kinds: ["seo-autopilot"] },
  { title: "📅 À venir", kinds: ["card-due-soon"] },
];

const firstLine = (a: PendingAlert) => `• ${a.text.split("\n")[0]}`;

/** Alertes groupées par section ; l'intitulé de section n'apparaît que s'il y en a au moins deux. Au-delà de 8 lignes : « … et N autres ». */
function groupedLines(alerts: readonly PendingAlert[]): string[] {
  const buckets = SECTIONS.map((s) => ({ ...s, items: alerts.filter((a) => s.kinds.includes(a.kind)) }));
  const known = new Set(SECTIONS.flatMap((s) => s.kinds));
  buckets[buckets.length - 1].items.push(...alerts.filter((a) => !known.has(a.kind)));
  const used = buckets.filter((b) => b.items.length);

  let budget = MAX_LINES;
  const out: string[] = [];
  for (const b of used) {
    const take = b.items.slice(0, Math.max(0, budget));
    if (!take.length) break;
    budget -= take.length;
    if (used.length > 1) out.push(...(out.length ? [""] : []), b.title);
    out.push(...take.map(firstLine));
  }
  const more = alerts.length - (MAX_LINES - budget);
  if (more > 0) out.push(`… et ${more} autre${more > 1 ? "s" : ""}`);
  return out;
}

/** Pied de message groupé : lien du journal de l'autopilote dès qu'une alerte « seo-autopilot » est présente (le détail n'y figure pas). */
function autopilotFooter(alerts: readonly PendingAlert[], appUrl: string): string[] {
  return alerts.some((a) => a.kind === "seo-autopilot") ? ["", `Détails : ${link(appUrl, "/seo/autopilote")}`] : [];
}

/**
 * Un seul message par cycle : une alerte seule est envoyée telle quelle ; plusieurs sont regroupées par section
 * (urgent, code, à venir) pour ne pas inonder ton téléphone. Le résumé du matin ouvre le message et les autres
 * alertes suivent sous « À signaler aussi ».
 */
export function composeDigest(alerts: readonly PendingAlert[], appUrl: string): string {
  // Les résumés (matin, points YouTube et Autopilote SEO du lundi) s'affichent en entier, en tête ; les alertes ponctuelles suivent.
  const leads = alerts.filter((a) => a.kind === "digest" || a.kind === "youtube-weekly" || a.kind === "seo-autopilot-weekly").sort((a, b) => (a.kind === "digest" ? -1 : b.kind === "digest" ? 1 : 0));
  const rest = alerts.filter((a) => !leads.includes(a));
  if (leads.length) {
    const head = leads.map((a) => a.text).join("\n\n");
    if (!rest.length) return head;
    const text = [head, "", "⚠️ À signaler aussi :", ...groupedLines(rest), ...autopilotFooter(rest, appUrl)].join("\n");
    return text.length > MAX_CHARS_WITH_DIGEST ? `${text.slice(0, MAX_CHARS_WITH_DIGEST - 1)}…` : text;
  }

  if (alerts.length === 1) return alerts[0].text;
  const text = [`⚠️ ${alerts.length} alertes — Mission Control`, "", ...groupedLines(alerts), ...autopilotFooter(alerts, appUrl), "", link(appUrl, "/")].join("\n");
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text;
}

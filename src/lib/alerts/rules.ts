import { truncate } from "@/lib/email/text";

/** Règles d'alerte pures (heures calmes, rédaction des messages, regroupement) : testables sans base ni réseau. */

export type AlertKind = "email" | "card-blocked" | "card-overdue" | "task-error" | "vps-offline";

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
    text: `⏰ Tâche en retard — « ${truncate(o.title, 80)} » (${truncate(o.project, 40)}), échéance ${o.dueDay.split("-").reverse().join("/")}\n${link(o.appUrl, `/projects/${o.projectId}`)}`,
  };
}

export function taskErrorAlert(o: { id: string; name: string; message: string | null }): PendingAlert {
  return { key: `task-error:${o.id}`, kind: "task-error", text: `❌ OpenClaw — échec : ${truncate(o.name, 80)}${o.message ? `\n${truncate(o.message, 160)}` : ""}` };
}

export function vpsOfflineAlert(o: { heartbeatId: string; silentMinutes: number }): PendingAlert {
  return { key: `vps-offline:${o.heartbeatId}`, kind: "vps-offline", text: `📴 VPS hors ligne — aucun signe de vie depuis ${o.silentMinutes} min` };
}

// ── Regroupement ──────────────────────────────────────────────

const MAX_LINES = 8;
const MAX_CHARS = 1500;

/**
 * Un seul message par cycle : une alerte seule est envoyée telle quelle ; plusieurs sont regroupées
 * (on n'inonde pas ton téléphone). Au-delà de 8, « … et N autres ».
 */
export function composeDigest(alerts: readonly PendingAlert[], appUrl: string): string {
  if (alerts.length === 1) return alerts[0].text;
  const shown = alerts.slice(0, MAX_LINES).map((a) => `• ${a.text.split("\n")[0]}`);
  const more = alerts.length - shown.length;
  const text = [`⚠️ ${alerts.length} alertes — Mission Control`, "", ...shown, ...(more > 0 ? [`… et ${more} autre${more > 1 ? "s" : ""}`] : []), "", link(appUrl, "/")].join("\n");
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text;
}

/**
 * Bloc « À traiter » de l'accueil : mise en liste et ordre de priorité, à partir des seules données déjà chargées.
 * Aucune requête ici ; les retards et blocages des projets sont ceux de la page Projets (`listProjects`).
 */
import { ago } from "@/lib/format";
import type { AccountDto, ProjectSummaryDto } from "@/lib/types";

export type AttentionLevel = "urgent" | "warning";

export interface AttentionItem {
  key: string;
  /** Ordre d'affichage : le plus petit d'abord. */
  rank: number;
  level: AttentionLevel;
  /** Mot affiché à côté de l'icône (jamais la couleur seule). */
  tag: "Panne" | "Échec" | "À reconnecter" | "Urgent" | "Bloqué" | "En retard" | "À faire";
  title: string;
  detail?: string;
  href: string;
}

export interface AttentionSources {
  health: { state: string; message: string | null; lastSeen: string | null };
  errorCount24h: number;
  tasks: { name: string; status: string; createdAt: Date }[];
  /** Tous les projets (les terminés sont ignorés ici). */
  projects: Pick<ProjectSummaryDto, "id" | "name" | "status" | "overdue" | "blockers">[];
}

const DAY_MS = 86_400_000;
const s = (n: number) => (n > 1 ? "s" : "");

/** Serveur, actions automatiques en échec, tâches de projet bloquées ou en retard. */
export function systemAttention(src: AttentionSources, now: Date = new Date()): AttentionItem[] {
  const items: AttentionItem[] = [];

  if (src.health.state === "OFFLINE" || src.health.state === "ERROR") {
    const offline = src.health.state === "OFFLINE";
    const detail = [src.health.message, src.health.lastSeen ? `Dernier signe de vie ${src.health.lastSeen}` : null].filter(Boolean).join(" · ");
    items.push({
      key: "server",
      rank: offline ? 0 : 1,
      level: "urgent",
      tag: "Panne",
      title: offline ? "Le serveur ne répond plus" : "Le serveur signale une erreur",
      detail: detail || undefined,
      href: "#actions-serveur",
    });
  }

  if (src.errorCount24h > 0) {
    const n = src.errorCount24h;
    const names = src.tasks.filter((t) => t.status === "ERROR" && now.getTime() - t.createdAt.getTime() < DAY_MS).map((t) => t.name);
    items.push({
      key: "tasks",
      rank: 2,
      level: "urgent",
      tag: "Échec",
      title: `${n} action${s(n)} automatique${s(n)} en échec depuis 24 h`,
      detail: names.join(", ") || undefined,
      href: "#actions-serveur",
    });
  }

  for (const p of src.projects) {
    if (p.status === "DONE") continue;
    const blocked = p.blockers;
    if (blocked.length) {
      items.push({
        key: `blocked-${p.id}`,
        rank: 4,
        level: "urgent",
        tag: "Bloqué",
        title: `${p.name} : ${blocked.length} tâche${s(blocked.length)} bloquée${s(blocked.length)}`,
        detail: blocked.map((b) => (b.blocker ? `${b.title} (${b.blocker})` : b.title)).join(", "),
        href: `/projects/${p.id}`,
      });
    }
    if (p.overdue > 0) {
      items.push({
        key: `late-${p.id}`,
        rank: 5,
        level: "warning",
        tag: "En retard",
        title: `${p.name} : ${p.overdue} tâche${s(p.overdue)} en retard`,
        href: `/projects/${p.id}`,
      });
    }
  }

  return items;
}

export function emailAttention({ urgentUnread, needsAction }: { urgentUnread: number; needsAction: number }): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (urgentUnread > 0) {
    items.push({
      key: "mail-urgent",
      rank: 3,
      level: "urgent",
      tag: "Urgent",
      // La boîte n'a pas de filtre de priorité dans l'adresse : le lien ouvre tous les non lus, le libellé le dit.
      title: `Emails non lus : dont ${urgentUnread} urgent${s(urgentUnread)}`,
      detail: "Pour les voir en premier, triez par « Urgents d'abord ».",
      href: "/inbox?status=unread",
    });
  }
  if (needsAction > 0) {
    items.push({
      key: "mail-action",
      rank: 6,
      level: "warning",
      tag: "À faire",
      title: `${needsAction} email${s(needsAction)} marqué${s(needsAction)} « nécessite action »`,
      href: "/inbox?status=needs_action",
    });
  }
  return items;
}

/** Même règle que la coquille d'origine : au-delà, sur les comptes actifs, la synchronisation est considérée arrêtée. */
const STALE_MS = 5 * 60_000;

/** Comptes email qui ne se synchronisent plus : connexion refusée, erreur, ou synchronisation arrêtée. */
export function accountAttention(accounts: AccountDto[], now: number = Date.now()): AttentionItem[] {
  const items: AttentionItem[] = [];
  // Un compte désactivé l'a été volontairement : rien à signaler.
  const enabled = accounts.filter((a) => a.enabled);
  const names = (list: AccountDto[]) => list.map((a) => a.label).join(", ");

  const reauth = enabled.filter((a) => a.status === "NEEDS_REAUTH");
  if (reauth.length) {
    items.push({
      key: "account-reauth",
      rank: 2.2,
      level: "urgent",
      tag: "À reconnecter",
      title: `${reauth.length} compte${s(reauth.length)} email à reconnecter`,
      detail: names(reauth),
      href: "/accounts",
    });
  }

  const failed = enabled.filter((a) => a.status === "ERROR");
  if (failed.length) {
    items.push({
      key: "account-error",
      rank: 2.4,
      level: "urgent",
      tag: "Échec",
      title: `${failed.length} compte${s(failed.length)} email en erreur de synchronisation`,
      detail: names(failed),
      href: "/accounts",
    });
  }

  // Les comptes de démo n'ont pas de vraie synchro : ils ne déclenchent pas cette alerte.
  const active = enabled.filter((a) => !a.demo);
  const lastSync = active.map((a) => a.lastSyncAt).filter((d): d is string => !!d).sort().pop() ?? null;
  if (active.length > 0 && (!lastSync || now - new Date(lastSync).getTime() > STALE_MS)) {
    items.push({
      key: "sync-stopped",
      rank: 2.6,
      level: "urgent",
      tag: "Panne",
      title: "La synchronisation des emails est arrêtée",
      detail: lastSync ? `Dernière synchronisation ${ago(lastSync)}` : "Aucune synchronisation réussie pour l'instant.",
      href: "/accounts",
    });
  }

  return items;
}

/**
 * Texte du message « Rien d'urgent », ou `null` s'il est interdit : un point est affiché, ou les emails et leurs comptes
 * n'ont pas encore été vérifiés. On n'affirme rien sur un serveur dont aucun signal n'a été reçu.
 */
export function calmMessage({ items, statsLoaded, serverState }: { items: AttentionItem[]; statsLoaded: boolean; serverState: string }): string | null {
  if (items.length > 0 || !statsLoaded) return null;
  if (serverState === "UNKNOWN") return "Aucun email urgent, aucune tâche bloquée ou en retard. État du serveur inconnu : aucun signal reçu.";
  return "Aucune panne, aucun email urgent, aucune tâche bloquée ou en retard.";
}

export const sortAttention = (items: AttentionItem[]) => [...items].sort((a, b) => a.rank - b.rank);

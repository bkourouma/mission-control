/**
 * Sessions Claude (PC et cloud) : états affichés. PUR (aucune dépendance serveur), utilisable dans le navigateur et testable.
 *
 * LOCAL : l'état se déduit de ce que l'agent du PC a rapporté (processus vivant ? transcript modifié il y a combien de temps ?).
 *         Si l'agent lui-même ne donne plus signe de vie, « en cours » ne veut plus rien dire : on l'écrit.
 * CLOUD : le dashboard ne voit que GitHub (branche, pull request). Il ne dit jamais « en cours » : il dit ce qu'il sait.
 */

export type LocalSessionState = "WORKING" | "IDLE" | "ENDED" | "OFFLINE";
export type CloudSessionState = "RECENT" | "OPEN_PR" | "MERGED" | "CLOSED" | "BRANCH";

/** Transcript modifié depuis moins que ça = Claude est en train de travailler. */
export const WORKING_MS = 45_000;
/** Sans rapport de l'agent depuis ce délai, l'état des sessions locales est « inconnu » (l'agent est arrêté ou le PC éteint). */
export const AGENT_STALE_MS = 90_000;
/** Activité GitHub plus récente que ça sur une branche / PR encore ouverte = « activité récente ». */
export const CLOUD_RECENT_MS = 30 * 60_000;

export interface LocalSessionFacts {
  live: boolean;
  lastActivityAt: Date | null;
  lastSeenAt: Date | null;
}

export function localSessionState(s: LocalSessionFacts, now: Date = new Date()): LocalSessionState {
  if (!s.live) return "ENDED";
  if (!s.lastSeenAt || now.getTime() - s.lastSeenAt.getTime() > AGENT_STALE_MS) return "OFFLINE";
  if (s.lastActivityAt && now.getTime() - s.lastActivityAt.getTime() < WORKING_MS) return "WORKING";
  return "IDLE";
}

export interface CloudSessionFacts {
  prState: string | null;
  lastActivityAt: Date | null;
}

export function cloudSessionState(s: CloudSessionFacts, now: Date = new Date()): CloudSessionState {
  if (s.prState === "MERGED") return "MERGED";
  if (s.prState === "CLOSED") return "CLOSED";
  if (s.lastActivityAt && now.getTime() - s.lastActivityAt.getTime() < CLOUD_RECENT_MS) return "RECENT";
  return s.prState === "OPEN" ? "OPEN_PR" : "BRANCH";
}

export const LOCAL_STATE_META: Record<LocalSessionState, { label: string; hint: string; cls: string }> = {
  WORKING: { label: "Travaille", hint: "Claude écrit ou exécute quelque chose en ce moment", cls: "bg-high/15 text-high" },
  IDLE: { label: "Ouverte", hint: "Session ouverte, en attente de votre prochain message", cls: "bg-ok/15 text-ok" },
  ENDED: { label: "Fermée", hint: "La session est terminée", cls: "bg-muted text-muted-foreground" },
  OFFLINE: { label: "État inconnu", hint: "L'agent du PC ne répond plus : dernier état connu", cls: "bg-muted text-muted-foreground" },
};

export const CLOUD_STATE_META: Record<CloudSessionState, { label: string; hint: string; cls: string }> = {
  RECENT: { label: "Activité récente", hint: "Du nouveau sur GitHub depuis moins de 30 minutes", cls: "bg-high/15 text-high" },
  OPEN_PR: { label: "PR ouverte", hint: "Une pull request attend votre relecture", cls: "bg-ok/15 text-ok" },
  MERGED: { label: "Fusionnée", hint: "La pull request est fusionnée", cls: "bg-muted text-muted-foreground" },
  CLOSED: { label: "Fermée", hint: "La pull request a été fermée sans fusion", cls: "bg-muted text-muted-foreground" },
  BRANCH: { label: "Branche", hint: "Une branche de Claude sans pull request", cls: "bg-muted text-muted-foreground" },
};

/** Lien d'une session claude.ai/code trouvé dans le corps d'une PR. */
const SESSION_URL_RE = /https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9]+)/;
export const extractSessionUrl = (text: string | null | undefined): string | null => SESSION_URL_RE.exec(text ?? "")?.[0] ?? null;

/** Branches créées par le relais du VPS (issue → PR) : suivies comme « runs », pas comme sessions cloud. */
export const isRelayBranch = (branch: string) => /^claude\/issue-\d+$/.test(branch);

/** Clé stable d'une session cloud : une branche d'un dépôt (GitHub ignore la casse des dépôts). */
export const cloudKey = (repo: string, branch: string) => `${repo.toLowerCase()}#${branch}`;

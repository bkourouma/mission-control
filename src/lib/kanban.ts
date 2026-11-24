import type { CardDto, CardStatus } from "@/lib/types";

/**
 * Logique du Kanban partagée entre le serveur (renumérotation en base) et le navigateur
 * (mise à jour optimiste pendant le glisser-déposer). Aucune dépendance serveur ici.
 */

export const CARD_STATUSES: CardStatus[] = ["TODO", "DOING", "BLOCKED", "DONE"];

/** Palette des projets : sélecteur de couleur de l'interface et couleurs attribuées par les scripts d'import. */
export const PROJECT_COLORS = ["#6366f1", "#22c55e", "#f59e0b", "#ec4899", "#06b6d4", "#a855f7", "#ef4444", "#84cc16"];

export const STATUS_META: Record<CardStatus, { label: string; hint: string; dot: string; ring: string }> = {
  TODO: { label: "À faire", hint: "Pas encore commencé", dot: "bg-muted-foreground", ring: "ring-border" },
  DOING: { label: "En cours", hint: "On y travaille", dot: "bg-info", ring: "ring-info/30" },
  BLOCKED: { label: "Bloqué", hint: "En attente de quelqu'un ou de quelque chose", dot: "bg-urgent", ring: "ring-urgent/30" },
  DONE: { label: "Terminé", hint: "Fait", dot: "bg-ok", ring: "ring-ok/30" },
};

/**
 * Déplace `movedId` à la position `toIndex` dans une liste d'ids (les autres gardent leur ordre relatif).
 * L'index est borné : trop grand = fin de liste, négatif = début.
 */
export function reorderIds(ids: readonly string[], movedId: string, toIndex: number): string[] {
  const rest = ids.filter((id) => id !== movedId);
  const at = Math.min(Math.max(0, Math.trunc(toIndex)), rest.length);
  return [...rest.slice(0, at), movedId, ...rest.slice(at)];
}

/** Cartes d'un projet rangées par colonne, dans l'ordre d'affichage. */
export function groupByStatus(cards: readonly CardDto[]): Record<CardStatus, CardDto[]> {
  const out: Record<CardStatus, CardDto[]> = { TODO: [], DOING: [], BLOCKED: [], DONE: [] };
  for (const c of [...cards].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))) out[c.status].push(c);
  return out;
}

/**
 * Résultat attendu d'un déplacement (pour l'afficher tout de suite, avant la réponse du serveur) :
 * la carte change de colonne, et les rangs des colonnes touchées sont renumérotés 0..n-1.
 */
export function applyMove(cards: readonly CardDto[], id: string, status: CardStatus, index: number): CardDto[] {
  const moved = cards.find((c) => c.id === id);
  if (!moved) return [...cards];
  const grouped = groupByStatus(cards);
  const target = reorderIds(grouped[status].map((c) => c.id), id, index);
  const source = grouped[moved.status].filter((c) => c.id !== id).map((c) => c.id);
  const rank = new Map<string, number>();
  target.forEach((cid, i) => rank.set(cid, i));
  if (moved.status !== status) source.forEach((cid, i) => rank.set(cid, i));

  return cards.map((c) => {
    if (c.id === id) return { ...c, status, position: rank.get(c.id) ?? 0, blocker: status === "BLOCKED" ? c.blocker : null };
    return rank.has(c.id) ? { ...c, position: rank.get(c.id) as number } : c;
  });
}

/** Avancement en % (cartes terminées / total). */
export function progressOf(cards: readonly Pick<CardDto, "status">[]): number {
  return cards.length ? Math.round((cards.filter((c) => c.status === "DONE").length / cards.length) * 100) : 0;
}

/** « 2026-10-15T00:00:00Z » → le 15 octobre en heure LOCALE (sans décalage d'un jour selon le fuseau). */
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Jour calendaire local « AAAA-MM-JJ ». */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * En retard = échéance strictement AVANT aujourd'hui (le jour J n'est pas un retard) et carte non terminée.
 * On compare des jours calendaires : les échéances sont enregistrées à minuit UTC, sans heure.
 */
export const isOverdue = (c: Pick<CardDto, "status" | "dueDate">, now: Date = new Date()) =>
  c.status !== "DONE" && !!c.dueDate && c.dueDate.slice(0, 10) < ymd(now);

/**
 * Écran affiché quand la fiche d'un projet ne se charge pas.
 * Un 404 (ou aucune donnée) est un projet introuvable : rien à retenter, et le message ne répète pas le titre.
 * Toute autre erreur (réseau, 403, 5xx…) garde son message et propose « Réessayer ».
 */
export function projectErrorView(error: { status?: number; message: string } | null | undefined): { title: string; message: string; retry: boolean } {
  if (!error || error.status === 404) return { title: "Projet introuvable", message: "Il a peut-être été supprimé.", retry: false };
  return { title: "Impossible de charger le projet", message: error.message, retry: true };
}

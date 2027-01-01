import { format, isThisYear, isToday, isTomorrow } from "date-fns";
import { fr } from "date-fns/locale";
import { ApiError } from "@/lib/api-client";
import type { GuestCounts } from "@/lib/crm/core";

/** Accord en français : singulier jusqu'à 1 (zéro compris), pluriel au-delà. */
export const accord = (n: number, one: string, many = `${one}s`): string => (n > 1 ? many : one);
export const compte = (n: number, one: string, many?: string): string => `${n} ${accord(n, one, many)}`;

/** Parts de la barre d'entonnoir d'un événement (parts vides écartées), libellés accordés. */
export function funnelSegments(counts: GuestCounts): { key: "att" | "acc" | "may" | "inv" | "dec" | "tar"; n: number; label: string }[] {
  const dec = counts.declined + counts.noShow;
  return (
    [
      { key: "att", n: counts.attended, label: accord(counts.attended, "présent") },
      { key: "acc", n: counts.accepted, label: accord(counts.accepted, "confirmé") },
      { key: "may", n: counts.maybe, label: "peut-être" },
      { key: "inv", n: counts.invited, label: "sans réponse" },
      { key: "dec", n: dec, label: accord(dec, "décliné ou absent", "déclinés ou absents") },
      { key: "tar", n: counts.targeted, label: "à inviter" },
    ] as const
  ).filter((s) => s.n > 0);
}

/** Date prévue (relance, événement) : toujours le jour et le mois. `shortDate` ne convient qu'aux dates passées. */
export function plannedDate(iso: string): string {
  const d = new Date(iso);
  if (isToday(d)) return "aujourd'hui";
  if (isTomorrow(d)) return "demain";
  return format(d, isThisYear(d) ? "EEE d MMM" : "d MMM yyyy", { locale: fr });
}

/** Participation pointée par l'organisateur : le serveur refuse alors toute réponse (409). */
export const rsvpChoiceLocked = (status: string | null): boolean => status === "ATTENDED" || status === "NO_SHOW";

export const NETWORK_ERROR = "Connexion impossible. Vérifiez votre réseau et réessayez.";

/** Message à montrer sur la page publique : celui du serveur tel quel, sinon une phrase en français. */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  // `fetch` lève une TypeError (« Failed to fetch ») quand la requête n'aboutit pas.
  if (err instanceof TypeError) return NETWORK_ERROR;
  return "Une erreur est survenue. Réessayez.";
}

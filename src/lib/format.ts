import { format, formatDistanceToNowStrict, isThisYear, isToday, isYesterday } from "date-fns";
import { fr } from "date-fns/locale";

/** Heure courte façon messagerie : « 14:32 », « hier », « lun. », « 12 mars », « 12/03/24 ». */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  const now = Date.now();
  if (isToday(d)) return format(d, "HH:mm");
  if (isYesterday(d)) return "hier";
  // Une date à venir en jour seul (« lun. ») se lirait comme passée : date complète.
  if (d.getTime() > now) return format(d, "d MMM yyyy", { locale: fr });
  if (now - d.getTime() < 6 * 86_400_000) return format(d, "EEE", { locale: fr });
  return isThisYear(d) ? format(d, "d MMM", { locale: fr }) : format(d, "dd/MM/yy");
}

export const fullDate = (iso: string) => format(new Date(iso), "EEEE d MMMM yyyy 'à' HH:mm", { locale: fr });

/** « il y a 3 min » */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "jamais";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 45_000) return "à l'instant";
  return formatDistanceToNowStrict(new Date(iso), { locale: fr, addSuffix: true });
}

/** 184320 → « 180 Ko » (unités françaises : o, Ko, Mo, Go). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  const units = ["Ko", "Mo", "Go"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 10 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1).replace(".", ",")} ${units[i]}`;
}

export const senderLabel = (e: { fromName: string | null; fromAddress: string }) => e.fromName || e.fromAddress;

export function initials(name: string): string {
  const parts = name.replace(/[<>"@].*$/, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

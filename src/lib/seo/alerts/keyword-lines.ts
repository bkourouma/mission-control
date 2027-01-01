/**
 * Une ligne par mot-clé dans les messages (WhatsApp et e-mail) : l'ordinateur et le mobile d'une même baisse gardent chacun leur fiche
 * en base, mais tiennent sur une seule ligne. Module PUR.
 */
import { NOT_RANKED_POSITION } from "@/lib/seo/rank-types";
import { parseOpenKey } from "./rank-rules";
import { parseAlertDetail, type AlertDetail } from "./types";

export interface KeywordAlert {
  kind?: string;
  dedupKey: string;
  detail: string;
}

/** Identité du mot-clé d'une alerte de baisse (chute ou sortie du top 10), sans l'appareil ; null pour les autres alertes. */
function keywordOf(a: KeywordAlert): string | null {
  if (a.kind !== "position_drop" && a.kind !== "leave_top10") return null;
  return parseOpenKey(a.dedupKey, a.kind)?.keywordId ?? null;
}

/** Réunit les alertes de baisse d'un même mot-clé, à la place de la première ; les autres alertes restent seules. Ordre conservé. */
export function groupByKeyword<T extends KeywordAlert>(alerts: readonly T[]): T[][] {
  const out: T[][] = [];
  const byKeyword = new Map<string, T[]>();
  for (const a of alerts) {
    const id = keywordOf(a);
    const known = id ? byKeyword.get(id) : undefined;
    if (known) {
      known.push(a);
      continue;
    }
    const group = [a];
    out.push(group);
    if (id) byKeyword.set(id, group);
  }
  return out;
}

const side = (v: AlertDetail["before"]): string => (v === null ? "hors du top 100" : String(v ?? "—"));

/** Une alerte de baisse devenue critique après avoir été annoncée sur ce canal : le message dit qu'elle s'aggrave. */
export function isAggravated(a: { severity: string; detail: string }, channel: "announcedAt" | "mailedAt"): boolean {
  return a.severity === "critical" && parseAlertDetail(a.detail)[channel] !== undefined;
}

/**
 * Position « après » d'une alerte de baisse, pour la comparer à celle déjà annoncée : hors du top 100 = 100, page lue jusqu'au rang 18 =
 * 19 au mieux, chute groupée = somme de ses mots-clés. null : rien de comparable.
 */
export function rankOf(detail: AlertDetail): number | null {
  const rank = (v: AlertDetail["after"]): number | null => {
    if (v === null) return NOT_RANKED_POSITION;
    if (typeof v === "number") return v;
    const read = typeof v === "string" ? /au-delà du rang (\d+)/.exec(v) : null;
    return read ? Number(read[1]) + 1 : null;
  };
  if (!detail.items) return rank(detail.after);
  const ranks = detail.items.map((i) => rank(i.after));
  return ranks.some((r) => r === null) ? null : ranks.reduce<number>((sum, r) => sum + r!, 0);
}

/** « s'aggrave », ou « se confirme » quand aucune position n'est pire que celle déjà annoncée. */
function worsening(details: readonly AlertDetail[]): string {
  const notWorse = (d: AlertDetail): boolean => d.announcedRank !== undefined && (rankOf(d) ?? Infinity) <= d.announcedRank;
  return `${details.every(notWorse) ? "se confirme" : "s'aggrave"} et devient critique`;
}

/** Aggravation d'une chute groupée : le nombre de mots-clés, pas la liste déjà envoyée. */
export function aggravatedBatchTitle(detail: string): string {
  const d = parseAlertDetail(detail);
  return `La chute groupée de ${d.items?.length ?? 0} mots-clés sur ${d.device === "mobile" ? "mobile" : "ordinateur"} ${worsening([d])}`;
}

/**
 * « « logiciel syndic » recule : ordinateur 3 → 15, mobile 4 → hors du top 100 » (une entrée par appareil) ; `aggravated` : la
 * baisse était déjà annoncée, « La baisse de « logiciel syndic » s'aggrave et devient critique : mobile 4 → 56 » (« se confirme » si 56 n'est pas pire).
 */
export function keywordTitle(subject: string, alerts: readonly KeywordAlert[], aggravated = false): string {
  const byDevice = new Map<string, string>();
  for (const a of alerts) {
    const d = parseAlertDetail(a.detail);
    const device = d.device === "mobile" ? "mobile" : "ordinateur";
    if (!byDevice.has(device)) byDevice.set(device, `${device} ${side(d.before)} → ${side(d.after)}`);
  }
  return `${aggravated ? `La baisse de « ${subject} » ${worsening(alerts.map((a) => parseAlertDetail(a.detail)))}` : `« ${subject} » recule`} : ${[byDevice.get("ordinateur"), byDevice.get("mobile")].filter(Boolean).join(", ")}`;
}

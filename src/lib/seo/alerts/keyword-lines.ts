/**
 * Une ligne par mot-clé dans les messages (WhatsApp et e-mail) : l'ordinateur et le mobile d'une même baisse gardent chacun leur fiche
 * en base, mais tiennent sur une seule ligne. Module PUR.
 */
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

/** « « logiciel syndic » recule : ordinateur 3 → 15, mobile 4 → hors du top 100 » (une entrée par appareil). */
export function keywordTitle(subject: string, alerts: readonly KeywordAlert[]): string {
  const byDevice = new Map<string, string>();
  for (const a of alerts) {
    const d = parseAlertDetail(a.detail);
    const device = d.device === "mobile" ? "mobile" : "ordinateur";
    if (!byDevice.has(device)) byDevice.set(device, `${device} ${side(d.before)} → ${side(d.after)}`);
  }
  return `« ${subject} » recule : ${[byDevice.get("ordinateur"), byDevice.get("mobile")].filter(Boolean).join(", ")}`;
}

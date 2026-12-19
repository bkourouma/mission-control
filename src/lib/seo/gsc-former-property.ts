import type { DayTotal, GscRowData } from "@/lib/seo/gsc-import";

/**
 * Ancienne propriété Search Console d'un site qui a changé de domaine (`Site.gscFormerProperty`).
 *
 * Après un changement d'adresse, Google montre encore l'ancienne adresse pendant des jours ou des semaines : ses clics
 * arrivent bien sur le site (par la redirection), mais sont comptés dans l'ancienne propriété. L'import lit donc les deux
 * propriétés et réunit leurs lignes. Les pages de l'ancienne sont ramenées sous l'adresse en vigueur, pour qu'une même page
 * garde une seule histoire avant et après le changement.
 *
 * Seule une ancienne propriété « préfixe d'URL » est prise en charge : toutes ses pages commencent par le même préfixe
 * exact, que l'on remplace. Une propriété « sc-domain: » mêle plusieurs préfixes (http, https, www, sous-domaines).
 */

export interface FormerSource {
  /** La propriété à lire en complément. */
  property: string;
  /** Préfixe exact de ses pages : « https://ancien.exemple/ ». */
  oldPrefix: string;
  /** Préfixe qui le remplace : « https://nouveau.exemple/ ». */
  newPrefix: string;
}

const hostOf = (prefix: string): string => new URL(prefix).hostname.replace(/^www\./, "");

/** Préfixe des pages d'une propriété « préfixe d'URL » (son origine suivie de « / ») ; null pour « sc-domain: » ou un texte illisible. */
export function pagePrefixOfProperty(property: string | null | undefined): string | null {
  const text = property?.trim() ?? "";
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.username || url.password) return null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

/**
 * L'ancienne propriété à lire en complément, ou null : aucune, illisible, « sc-domain: », ou du même hôte que le site.
 * Même hôte : les lignes des deux propriétés auraient les mêmes clés et seraient additionnées, donc comptées deux fois.
 */
export function formerSource(site: { domain?: string | null; gscProperty?: string | null; gscFormerProperty?: string | null }): FormerSource | null {
  const property = site.gscFormerProperty?.trim();
  if (!property) return null;
  const oldPrefix = pagePrefixOfProperty(property);
  if (!oldPrefix) return null;
  const domain = (site.domain ?? "").trim().toLowerCase().replace(/^www\./, "");
  // Les pages de la propriété en vigueur portent son origine (avec ou sans « www. ») ; à défaut, le domaine du site.
  const newPrefix = pagePrefixOfProperty(site.gscProperty) ?? (domain ? `https://${domain}/` : null);
  if (!newPrefix || hostOf(oldPrefix) === hostOf(newPrefix)) return null;
  return { property, oldPrefix, newPrefix };
}

/** Une page de l'ancienne propriété, ramenée sous l'adresse en vigueur. Toute autre adresse est rendue telle quelle. */
export function remapFormerPage(page: string, source: Pick<FormerSource, "oldPrefix" | "newPrefix">): string {
  return page.startsWith(source.oldPrefix) ? source.newPrefix + page.slice(source.oldPrefix.length) : page;
}

/** Champs du site qui décident de l'adresse des pages dans les données Search Console (à passer à `select`). */
export const GSC_PAGE_SITE_FIELDS = { domain: true, gscProperty: true, gscFormerProperty: true } as const;

/**
 * Adresse sous laquelle chercher une page dans les données Search Console. Une adresse enregistrée avant le changement de
 * domaine (recommandation, référence d'une mesure d'effet) est ramenée sous l'adresse en vigueur, comme le sont les données
 * elles-mêmes. Sans ancienne propriété, ou pour toute autre adresse, l'adresse est rendue telle quelle.
 */
export function currentGscPage(page: string, site: Parameters<typeof formerSource>[0]): string {
  const source = formerSource(site);
  return source ? remapFormerPage(page, source) : page;
}

/** Moyenne de deux positions, pondérée par les impressions ; sans impression, la première position connue. */
const weighted = (a: { position: number; impressions: number }, b: { position: number; impressions: number }): number => {
  const impressions = a.impressions + b.impressions;
  return impressions > 0 ? (a.position * a.impressions + b.position * b.impressions) / impressions : a.position || b.position;
};

/** Lignes de deux propriétés d'un même site : celles de même clé sont additionnées (position pondérée par les impressions). */
export function mergeGscRows(rows: GscRowData[]): GscRowData[] {
  const byKey = new Map<string, GscRowData>();
  for (const r of rows) {
    const key = [r.date, r.query, r.page, r.country, r.device].join("\u0000");
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...r });
      continue;
    }
    prev.position = weighted(prev, r);
    prev.clicks += r.clicks;
    prev.impressions += r.impressions;
    prev.ctr = prev.impressions > 0 ? prev.clicks / prev.impressions : 0;
  }
  return [...byKey.values()];
}

/** Totaux par jour de deux propriétés d'un même site, additionnés jour par jour et appareil par appareil. */
export function mergeDayTotals(a: Map<string, DayTotal[]>, b: Map<string, DayTotal[]>): Map<string, DayTotal[]> {
  const out = new Map<string, Map<string, DayTotal>>();
  for (const source of [a, b]) {
    for (const [date, totals] of source) {
      const byDevice = out.get(date) ?? new Map<string, DayTotal>();
      for (const t of totals) {
        const prev = byDevice.get(t.device);
        if (!prev) {
          byDevice.set(t.device, { ...t });
          continue;
        }
        prev.position = weighted(prev, t);
        prev.clicks += t.clicks;
        prev.impressions += t.impressions;
        prev.ctr = prev.impressions > 0 ? prev.clicks / prev.impressions : 0;
      }
      out.set(date, byDevice);
    }
  }
  return new Map([...out].map(([date, byDevice]) => [date, [...byDevice.values()]]));
}

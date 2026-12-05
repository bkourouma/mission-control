/** Logique PURE de l'écran « Contenus » : adresses, tri, phrases d'état. Aucun import de Prisma (importable côté client). */
import { CONTENT_INVENTORY_NAV } from "@/lib/seo/content-inventory/nav";
import { inventoryQueryParams, type InventoryQuery, type InventorySortKey } from "@/lib/seo/content-inventory/list";
import { formatRangeFr } from "@/lib/seo/period";
import type { DateRange } from "@/lib/seo/types";
import type { InventorySources } from "@/lib/seo/content-inventory/types";

/** Adresse de l'écran avec la requête (page remise à 1 sauf si `patch.page` est donné). */
export function inventoryHref(siteId: string, query: InventoryQuery, patch: Partial<InventoryQuery> = {}): string {
  const next: InventoryQuery = { ...query, page: 1, ...patch };
  const qs = inventoryQueryParams(next).toString();
  const base = CONTENT_INVENTORY_NAV.href(siteId);
  return qs ? `${base}?${qs}` : base;
}

/** Adresse de l'export CSV : mêmes filtres et même tri, sans pagination. */
export function inventoryCsvHref(siteId: string, query: InventoryQuery): string {
  const params = inventoryQueryParams({ ...query, page: 1 });
  params.delete("taille");
  params.set("format", "csv");
  return `/api/seo/${encodeURIComponent(siteId)}/contenus?${params.toString()}`;
}

const TEXT_SORTS: readonly InventorySortKey[] = ["path", "status"];

/** Adresse du tri sur une colonne : un nouveau clic sur la colonne active inverse le sens. */
export function sortHref(siteId: string, query: InventoryQuery, key: InventorySortKey): string {
  const dir = query.sort === key ? (query.dir === "asc" ? "desc" : "asc") : TEXT_SORTS.includes(key) ? "asc" : "desc";
  return inventoryHref(siteId, query, { sort: key, dir });
}

export function ariaSort(query: InventoryQuery, key: InventorySortKey): "ascending" | "descending" | "none" {
  if (query.sort !== key) return "none";
  return query.dir === "asc" ? "ascending" : "descending";
}

/** Extrait lisible « Page 2 sur 5 ». */
export const pageLabel = (page: number, pageCount: number): string => `Page ${page} sur ${pageCount}`;

export interface SourceNotice {
  key: "gsc" | "audit" | "ga4";
  text: string;
  link: { href: string; label: string } | null;
}

/** Messages NON bloquants, un par source absente. */
export function sourceNotices(
  siteId: string,
  sources: InventorySources & { gscProperty: boolean; ga4Property: boolean },
): SourceNotice[] {
  const id = encodeURIComponent(siteId);
  const out: SourceNotice[] = [];
  if (!sources.hasGsc) {
    out.push(
      sources.gscProperty
        ? {
            key: "gsc",
            text: "Search Console est reliée, mais Google n'a pas encore livré de données. En attendant, les pages ne peuvent pas être évaluées : leur statut reste « Non évalué ».",
            link: { href: `/seo/${id}/search-console`, label: "Voir l'état de la collecte" },
          }
        : {
            key: "gsc",
            text: "Search Console n'est pas reliée à ce site. Sans elle, nous ne pouvons pas juger le trafic : le statut de chaque page reste « Non évalué ».",
            link: { href: `/seo/${id}/parametres`, label: "Relier Search Console" },
          },
    );
  }
  if (!sources.hasAudit) {
    out.push({
      key: "audit",
      text: "Aucun audit réussi pour ce site : les colonnes titre, mots, profondeur, liens entrants et indexable restent vides.",
      link: { href: `/seo/${id}/audit`, label: "Lancer un audit" },
    });
  }
  if (!sources.hasGa4) {
    out.push({
      key: "ga4",
      text: sources.ga4Property
        ? "Google Analytics 4 est relié, mais n'a pas encore livré de données : les colonnes sessions et conversions affichent « — »."
        : "Google Analytics 4 n'est pas relié : les colonnes sessions et conversions affichent « — ».",
      link: { href: `/seo/${id}/parametres`, label: sources.ga4Property ? "Voir les paramètres" : "Relier Google Analytics 4" },
    });
  }
  return out;
}

/** Aucune source du tout : état vide complet. */
export const noSource = (s: InventorySources): boolean => !s.hasAudit && !s.hasGsc && !s.hasGa4;

/** Rappel des fenêtres de dates ; chaîne vide si aucune fenêtre n'est connue. */
export function windowsSentence(
  windows: { gsc90: DateRange; gscPrevious90: DateRange; gsc28: DateRange; ga4: DateRange | null } | null,
  ga4Window: DateRange | null,
): string {
  const parts: string[] = [];
  if (windows) {
    parts.push(`Search Console : 90 jours du ${formatRangeFr(windows.gsc90)} (comparés aux 90 jours du ${formatRangeFr(windows.gscPrevious90)}) et 28 jours du ${formatRangeFr(windows.gsc28)}.`);
  }
  const ga4 = windows?.ga4 ?? ga4Window;
  if (ga4) parts.push(`Google Analytics 4 : 90 jours du ${formatRangeFr(ga4)}.`);
  return parts.join(" ");
}

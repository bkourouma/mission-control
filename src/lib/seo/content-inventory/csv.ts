/** Export CSV de l'inventaire. Séparateur « ; », CRLF, neutralisation des formules : même moteur que les autres tableaux. Sans BOM (voir `csvBlob`). */
import { toCsv, type LogicColumn } from "@/components/seo/ui/data-table-logic";
import { INVENTORY_STATUS_LABELS, type InventoryRow } from "./types";

const round1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

export const INVENTORY_CSV_COLUMNS: readonly LogicColumn<InventoryRow>[] = [
  { key: "url", header: "Adresse", accessor: (r) => r.url },
  { key: "status", header: "Statut", accessor: (r) => INVENTORY_STATUS_LABELS[r.status] },
  { key: "reasons", header: "Raison", accessor: (r) => r.reasons.join(" ") },
  { key: "title", header: "Titre", accessor: (r) => r.audit?.title ?? null },
  { key: "wordCount", header: "Mots", accessor: (r) => r.audit?.wordCount ?? null },
  { key: "depth", header: "Profondeur", accessor: (r) => r.audit?.depth ?? null },
  { key: "inlinks", header: "Liens entrants", accessor: (r) => r.audit?.inlinks ?? null },
  { key: "statusCode", header: "Code HTTP", accessor: (r) => r.audit?.statusCode ?? null },
  { key: "indexable", header: "Indexable", accessor: (r) => (r.audit ? (r.audit.indexable ? "Oui" : "Non") : null) },
  { key: "clicks28", header: "Clics 28 j", accessor: (r) => r.gsc?.clicks28 ?? null },
  { key: "impressions28", header: "Impressions 28 j", accessor: (r) => r.gsc?.impressions28 ?? null },
  { key: "position28", header: "Position 28 j", accessor: (r) => round1(r.gsc?.position28) },
  { key: "clicks90", header: "Clics 90 j", accessor: (r) => r.gsc?.clicks90 ?? null },
  { key: "impressions90", header: "Impressions 90 j", accessor: (r) => r.gsc?.impressions90 ?? null },
  { key: "position90", header: "Position 90 j", accessor: (r) => round1(r.gsc?.position90) },
  { key: "trend", header: "Tendance des clics (%)", accessor: (r) => (r.gsc?.trend == null ? null : round1(r.gsc.trend * 100)) },
  { key: "sessions90", header: "Sessions organiques 90 j", accessor: (r) => r.ga4?.sessions90 ?? null },
  { key: "conversions90", header: "Conversions 90 j", accessor: (r) => r.ga4?.conversions90 ?? null },
];

export function inventoryCsv(rows: readonly InventoryRow[]): string {
  return toCsv(INVENTORY_CSV_COLUMNS, rows);
}

/** Nom de fichier sûr : « contenus-<domaine>-AAAA-MM-JJ.csv » (domaine réduit à [a-z0-9-], sans point). */
export function inventoryCsvFilename(domain: string, now: Date = new Date()): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "site";
  return `contenus-${slug}-${now.toISOString().slice(0, 10)}.csv`;
}

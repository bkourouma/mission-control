/**
 * Export CSV des liens à récupérer (module PUR). Même format que `export.ts` : BOM UTF-8, séparateur « ; », fin de ligne
 * CRLF, formules neutralisées (`csvCell`). Une donnée inconnue donne une cellule VIDE, jamais 0.
 */
import { CSV_BOM, csvCell, type CellValue } from "@/components/seo/ui/data-table-logic";
import type { ReclaimItem } from "./reclaim";

const SEPARATOR = ";";
const EOL = "\r\n";

const HEADERS = [
  "Page perdue",
  "Motif",
  "Liens",
  "Domaines sources",
  "Meilleure autorité (0-100)",
  "Principaux domaines sources",
  "Page proposée",
  "Proximité (%)",
  "Règle nginx",
  "Règle Apache",
];

const line = (cells: CellValue[]): string => cells.map((c) => csvCell(c)).join(SEPARATOR);

export function reclaimCsv(items: readonly ReclaimItem[]): string {
  const rows = items.map((r): CellValue[] => [
    r.targetUrl,
    r.reasonText,
    r.linkCount,
    r.domainCount,
    r.bestAuthority,
    r.sources.map((s) => s.domain).join(", "),
    r.proposal.url,
    r.proposal.fallback ? null : Math.round(r.proposal.score * 100),
    r.rules.nginx,
    r.rules.apache,
  ]);
  return CSV_BOM + [line(HEADERS), ...rows.map(line)].join(EOL) + EOL;
}

/** « backlinks-a-recuperer-<domaine>-AAAA-MM-JJ.csv » : uniquement [a-z0-9.-]. */
export function reclaimExportFilename(domain: string, date: Date): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80)
      .replace(/[-.]+$/g, "") || "site";
  return `backlinks-a-recuperer-${slug}-${date.toISOString().slice(0, 10)}.csv`;
}

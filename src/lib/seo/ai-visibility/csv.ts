/** Export CSV de la « Visibilité IA » : séparateur « ; », CRLF, BOM, formules neutralisées (via `csvCell`). Fonctions pures. */
import { CSV_BOM, csvCell } from "@/components/seo/ui/data-table-logic";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import type { MentionKind } from "./types";

export const MAX_CSV_ROWS = 5000;
const MAX_CSV_SOURCES = 12;

export interface VisibilityCsvRow {
  runDate: string;
  prompt: string;
  model: string;
  state: "cited" | "not_cited" | "failed";
  kind: MentionKind;
  sourceRank: number | null;
  competitors: string[];
  sources: string[];
  excerpt: string;
}

const HEADERS = [
  "Date du relevé",
  "Invite",
  "Modèle",
  "Site cité",
  "Où",
  "Rang de la source",
  "Concurrents cités",
  "Sources",
  "Extrait",
];
const STATE_LABEL = { cited: "Oui", not_cited: "Non", failed: "Échec" } as const;
const KIND_LABEL: Record<MentionKind, string> = { source: "Sources", text: "Texte", both: "Sources et texte", none: "" };

/** Le domaine du site n'est pas une colonne : il sert au nom du fichier (voir `visibilityCsvFilename`). */
export function buildVisibilityCsv(input: { siteDomain: string; rows: VisibilityCsvRow[] }): { csv: string; truncated: boolean } {
  const truncated = input.rows.length > MAX_CSV_ROWS;
  const lines = [HEADERS.map((h) => csvCell(h)).join(";")];
  for (const r of input.rows.slice(0, MAX_CSV_ROWS)) {
    lines.push(
      [
        csvCell(r.runDate),
        csvCell(r.prompt),
        csvCell(r.model),
        csvCell(STATE_LABEL[r.state]),
        csvCell(r.state === "cited" ? KIND_LABEL[r.kind] : ""),
        csvCell(r.sourceRank),
        csvCell(r.competitors.join(", ")),
        csvCell(r.sources.slice(0, MAX_CSV_SOURCES).join(" | ")),
        csvCell(r.excerpt),
      ].join(";"),
    );
  }
  return { csv: CSV_BOM + lines.join("\r\n") + "\r\n", truncated };
}

export function visibilityCsvFilename(siteDomain: string, date: string | Date): string {
  const slug =
    normalizeDomain(siteDomain)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "site";
  const iso = date instanceof Date ? (Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10)) : date.slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : "sans-date";
  return `visibilite-ia-${slug}-${day}.csv`;
}

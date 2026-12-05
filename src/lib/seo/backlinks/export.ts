/**
 * Exports CSV du module Backlinks (module PUR : le serveur n'a qu'à envoyer la chaîne).
 *
 * Format commun des exports : BOM UTF-8, séparateur « ; », fin de ligne CRLF, virgule décimale, formules neutralisées
 * (`csvCell`). Une donnée inconnue donne une cellule VIDE, jamais 0. Le rang est exporté en autorité 0-100.
 *
 * Choix : `anchorsCsv` produit UN fichier à deux blocs (répartition par type, ligne vide, puis ancres principales).
 */
import { CSV_BOM, csvCell, type CellValue } from "@/components/seo/ui/data-table-logic";
import { authorityFromRank, dofollowPercent } from "./authority";
import type {
  AnchorShare,
  AuthorityComparison,
  BacklinkRow,
  BacklinksDiff,
  ReferringDomainRow,
  SnapshotSummary,
  TopAnchor,
} from "./types";
import { ANCHOR_CATEGORY_LABELS } from "./types";

const SEPARATOR = ";";
const EOL = "\r\n";

export const BACKLINKS_EXPORT_TYPES = ["domaines", "liens", "ancres", "nouveaux-perdus", "concurrents", "evolution"] as const;
export type BacklinksExportType = (typeof BACKLINKS_EXPORT_TYPES)[number];

type Cells = CellValue[];

function line(cells: Cells): string {
  return cells.map((c) => csvCell(c)).join(SEPARATOR);
}

/** Bloc : en-têtes puis lignes, chaque ligne terminée par CRLF. */
function block(headers: string[], rows: Cells[]): string {
  return [line(headers), ...rows.map(line)].join(EOL) + EOL;
}

/** Date d'affichage AAAA-MM-JJ (les dates ISO complètes sont raccourcies). */
function day(date: string | null | undefined): string | null {
  if (!date) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : date;
}

const yesNo = (b: boolean): string => (b ? "oui" : "non");

const SPAM_HEADER = "Score de spam (0-100)";

/** Colonne « score de spam » : présente seulement si au moins une ligne a un score ; cellule vide pour un score inconnu. */
function withSpamColumn<T extends { spamScore?: number | null }>(rows: T[], headers: string[], cells: (r: T) => Cells): { headers: string[]; rows: Cells[] } {
  if (!rows.some((r) => typeof r.spamScore === "number")) return { headers, rows: rows.map(cells) };
  return { headers: [...headers, SPAM_HEADER], rows: rows.map((r) => [...cells(r), typeof r.spamScore === "number" ? r.spamScore : null]) };
}

export function domainsCsv(rows: Array<ReferringDomainRow & { spamScore?: number | null }>): string {
  const t = withSpamColumn(rows, ["Domaine", "Autorité (0-100)", "Liens", "Première vue", "Pays"], (r) => [r.domain, authorityFromRank(r.rank), r.backlinks, day(r.firstSeen), r.country]);
  return CSV_BOM + block(t.headers, t.rows);
}

export function linksCsv(rows: Array<BacklinkRow & { spamScore?: number | null }>): string {
  const t = withSpamColumn(
    rows,
    ["Page source", "Page cible", "Domaine source", "Ancre", "Dofollow", "Autorité du domaine (0-100)", "Première vue", "Dernière vue"],
    (r) => [r.urlFrom, r.urlTo, r.domainFrom, r.anchor, yesNo(r.dofollow), authorityFromRank(r.domainRank), day(r.firstSeen), day(r.lastSeen)],
  );
  return CSV_BOM + block(t.headers, t.rows);
}

export function anchorsCsv(top: TopAnchor[], shares: AnchorShare[]): string {
  const sharesBlock = block(
    ["Type d'ancre", "Liens", "Part (%)"],
    shares.map((s) => [ANCHOR_CATEGORY_LABELS[s.category] ?? s.category, s.backlinks, s.percent]),
  );
  const topBlock = block(
    ["Ancre", "Type d'ancre", "Liens", "Domaines référents"],
    top.map((a) => [a.anchor, ANCHOR_CATEGORY_LABELS[a.category] ?? a.category, a.backlinks, a.referringDomains]),
  );
  return CSV_BOM + sharesBlock + EOL + topBlock;
}

export function diffCsv(diff: BacklinksDiff): string {
  const rows: Cells[] = [];
  const link = (status: string, r: BacklinkRow): Cells => [
    status, "Lien", r.domainFrom, r.urlFrom, r.urlTo, r.anchor, yesNo(r.dofollow), authorityFromRank(r.domainRank), null, null, day(r.firstSeen),
  ];
  const domain = (status: string, r: ReferringDomainRow): Cells => [
    status, "Domaine", r.domain, null, null, null, null, authorityFromRank(r.rank), r.backlinks, r.country, day(r.firstSeen),
  ];
  for (const r of diff.newLinks) rows.push(link("Nouveau", r));
  for (const r of diff.lostLinks) rows.push(link("Perdu", r));
  for (const r of diff.newDomains) rows.push(domain("Nouveau", r));
  for (const r of diff.lostDomains) rows.push(domain("Perdu", r));
  return (
    CSV_BOM +
    block(
      ["Statut", "Type", "Domaine", "Page source", "Page cible", "Ancre", "Dofollow", "Autorité (0-100)", "Liens", "Pays", "Première vue"],
      rows,
    )
  );
}

export function comparisonCsv(c: AuthorityComparison): string {
  const rows: Cells[] = c.rows.map((r) => [
    r.domain,
    r.isOwn ? "oui" : "non",
    r.authority,
    r.gapToOwn,
    r.backlinks,
    r.referringDomains,
    r.dofollowPercent,
    day(r.collectedAt),
  ]);
  for (const domain of c.missing) rows.push([domain, "non", null, null, null, null, null, null]);
  return (
    CSV_BOM +
    block(
      ["Domaine", "Votre site", "Autorité (0-100)", "Écart avec votre site", "Liens", "Domaines référents", "Part dofollow (%)", "Date du relevé"],
      rows,
    )
  );
}

export function evolutionCsv(series: SnapshotSummary[]): string {
  return (
    CSV_BOM +
    block(
      ["Date du relevé", "Autorité (0-100)", "Liens", "Domaines référents", "Liens dofollow", "Liens nofollow", "Part dofollow (%)"],
      series.map((s) => [
        day(s.date),
        s.authority ?? authorityFromRank(s.rank),
        s.totalBacklinks,
        s.referringDomains,
        s.dofollow,
        s.nofollow,
        dofollowPercent(s.dofollow, s.nofollow),
      ]),
    )
  );
}

/** « backlinks-<type>-<domaine>-AAAA-MM-JJ.csv » : uniquement [a-z0-9.-], donc aucun guillemet ni retour à la ligne. */
export function backlinksExportFilename(type: BacklinksExportType, domain: string, date: Date): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80)
      .replace(/[-.]+$/g, "") || "site";
  return `backlinks-${type}-${slug}-${date.toISOString().slice(0, 10)}.csv`;
}

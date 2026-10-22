"use client";

/**
 * Tableau des problèmes de l'audit : DataTable du kit, filtres par niveau et par rapport dans la barre d'outils.
 * Composant client : `hrefFor` et `onSelect` sont des fonctions, donc à fournir depuis un autre composant client ;
 * depuis une page serveur, passer `hrefTemplate` (ex. « /seo/audit/controles/{checkId} »), sérialisable.
 * `selectedCheckId` (sérialisable) signale la ligne active ; `rowAction` (fonction) ajoute une colonne d'actions et ne
 * s'utilise que depuis un autre composant client.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type ReactNode } from "react";
import { AUDIT_REPORT_IDS, AUDIT_REPORT_LABELS, AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS } from "@/lib/seo/audit/types";
import { DataTable, type DataColumn } from "@/components/seo/ui";
import { NativeSelect } from "@/components/ui/native-select";
import {
  SEVERITY_RANK,
  filterIssues,
  hrefFromTemplate,
  newCountText,
  pagesText,
  rowReportLabel,
  sortIssues,
  type ReportFilter,
  type SeverityFilter,
} from "./issues-logic";
import { SeverityBadge } from "./severity-badge";
import type { IssueRowView } from "./types";

export function IssuesTable({
  issues,
  hrefFor,
  hrefTemplate,
  onSelect,
  selectedCheckId = null,
  rowAction,
  loading,
  exportFileName = "audit-problemes",
  className,
}: {
  issues: IssueRowView[];
  hrefFor?: (checkId: string) => string;
  hrefTemplate?: string;
  onSelect?: (checkId: string) => void;
  selectedCheckId?: string | null;
  rowAction?: (row: IssueRowView) => ReactNode;
  loading?: boolean;
  exportFileName?: string;
  className?: string;
}) {
  const router = useRouter();
  const severityId = useId();
  const reportId = useId();
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [report, setReport] = useState<ReportFilter>("all");

  const resolveHref = useMemo(
    () => (hrefFor ? hrefFor : hrefTemplate ? (checkId: string) => hrefFromTemplate(hrefTemplate, checkId) : undefined),
    [hrefFor, hrefTemplate],
  );
  const rows = useMemo(() => sortIssues(filterIssues(issues, { severity, report })), [issues, severity, report]);

  const columns = useMemo<DataColumn<IssueRowView>[]>(() => {
    const list: DataColumn<IssueRowView>[] = [
      {
        key: "label",
        header: "Contrôle",
        accessor: (r) => r.label,
        render: (r) => {
          const active = selectedCheckId !== null && r.checkId === selectedCheckId;
          const text = (
            <span className={active ? "font-semibold text-primary" : "font-medium"}>
              {r.label}
              {active && <span className="sr-only"> (sélectionné)</span>}
            </span>
          );
          return resolveHref ? (
            <Link
              href={resolveHref(r.checkId)}
              aria-current={active ? "true" : undefined}
              onClick={(e) => e.stopPropagation()}
              className="outline-none hover:underline focus-visible:underline pointer-coarse:inline-block pointer-coarse:py-2"
            >
              {text}
            </Link>
          ) : (
            text
          );
        },
      },
      { key: "report", header: "Rapport", accessor: (r) => rowReportLabel(r), hideOnMobile: true },
      {
        key: "severity",
        header: "Niveau",
        // Tri par gravité (Erreur d'abord) ; l'export CSV porte le libellé.
        accessor: (r) => SEVERITY_RANK[r.severity],
        render: (r) => <SeverityBadge severity={r.severity} />,
        csv: (r) => AUDIT_SEVERITY_LABELS[r.severity],
      },
      {
        key: "pages",
        header: "Pages",
        numeric: true,
        accessor: (r) => (r.scope === "site" ? -1 : r.pages),
        render: (r) => pagesText(r),
        csv: (r) => (r.scope === "site" ? "Site entier" : r.pages),
      },
      {
        key: "occurrences",
        header: "Occurrences",
        numeric: true,
        hideOnMobile: true,
        title: "Nombre total d'occurrences du problème (une page peut en compter plusieurs)",
        accessor: (r) => r.occurrences,
      },
      {
        key: "new",
        header: "Nouveaux",
        numeric: true,
        hideOnMobile: true,
        title: "Problèmes apparus depuis l'audit précédent (« — » : pas d'audit précédent comparable)",
        accessor: (r) => r.newCount,
        render: (r) => newCountText(r),
        csv: (r) => (r.newCount === null ? "" : r.newCount),
      },
    ];
    if (rowAction) {
      list.push({ key: "actions", header: "Actions", sortable: false, accessor: () => null, render: (r) => rowAction(r), csv: () => "" });
    }
    return list;
  }, [resolveHref, selectedCheckId, rowAction]);

  const onRowClick = resolveHref || onSelect ? (row: IssueRowView) => (onSelect ? onSelect(row.checkId) : router.push(resolveHref!(row.checkId))) : undefined;

  const toolbar = (
    <>
      <div className="flex min-w-0 items-center gap-1.5">
        <label htmlFor={severityId} className="text-xs text-muted-foreground">
          Niveau
        </label>
        <NativeSelect id={severityId} value={severity} onChange={(e) => setSeverity(e.target.value as SeverityFilter)} className="w-auto min-w-0">
          <option value="all">Tous</option>
          {AUDIT_SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {AUDIT_SEVERITY_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <label htmlFor={reportId} className="text-xs text-muted-foreground">
          Rapport
        </label>
        <NativeSelect id={reportId} value={report} onChange={(e) => setReport(e.target.value as ReportFilter)} className="w-auto min-w-0">
          <option value="all">Tous</option>
          {AUDIT_REPORT_IDS.map((r) => (
            <option key={r} value={r}>
              {AUDIT_REPORT_LABELS[r]}
            </option>
          ))}
        </NativeSelect>
      </div>
    </>
  );

  return (
    <DataTable
      className={className}
      columns={columns}
      rows={rows}
      getRowId={(r) => r.checkId}
      searchable={{ placeholder: "Rechercher un contrôle…", keys: ["label", "report"] }}
      exportFileName={exportFileName}
      caption="Problèmes détectés par l'audit"
      emptyLabel={severity === "all" && report === "all" ? "Aucun problème détecté." : "Aucun problème ne correspond à ces filtres."}
      loading={loading}
      toolbar={toolbar}
      onRowClick={onRowClick}
      pageSize={25}
    />
  );
}

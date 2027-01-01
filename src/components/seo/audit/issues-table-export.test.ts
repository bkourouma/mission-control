import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { toCsv } from "@/components/seo/ui/data-table-logic";
import { IssuesTable } from "./issues-table";
import type { IssueRowView } from "./types";

type TableProps = { columns: Parameters<typeof toCsv<IssueRowView>>[0]; rows: IssueRowView[]; exportFileName?: string };
let table: TableProps | null = null;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// Le tableau est remplacé pour lire les colonnes telles que l'export CSV les reçoit.
vi.mock("@/components/seo/ui", () => ({
  DataTable: (props: TableProps) => {
    table = props;
    return null;
  },
}));

const base = { checkId: "title-missing", label: "Titre manquant", severity: "ERROR", report: null, isCustom: false } as const;
const issues: IssueRowView[] = [
  { ...base, pages: 3, occurrences: 4, newCount: 1, scope: "page", impressions: 120, clicks: 7 },
  { ...base, checkId: "site-check", label: "Contrôle de site", pages: 0, occurrences: 1, newCount: null, scope: "site", impressions: null, clicks: null },
];

describe("export CSV du tableau des problèmes", () => {
  it("intitulés, ordre et valeurs figés ; les colonnes masquées sur téléphone restent exportées", () => {
    renderToStaticMarkup(createElement(IssuesTable, { issues, showImpact: true, sortMode: "severity", rowAction: () => null }));
    expect(table?.exportFileName).toBe("audit-problemes");
    const lines = toCsv(table!.columns, table!.rows).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Contrôle;Rapport;Niveau;Pages;Occurrences;Nouveaux;Impressions concernées;Clics concernés;Actions");
    const cells = lines.slice(1).map((l) => l.split(";"));
    const withoutReport = cells.map((c) => c.filter((_, i) => i !== 1)).sort();
    expect(withoutReport).toEqual(
      [
        ["Titre manquant", "Erreur", "3", "4", "1", "120", "7", ""],
        ["Contrôle de site", "Erreur", "Site entier", "1", "", "", "", ""],
      ].sort(),
    );
  });
});

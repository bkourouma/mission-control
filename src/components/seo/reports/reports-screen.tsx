"use client";

import { useMemo } from "react";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { createReportsApi } from "./api-source";
import type { ReportsApi, ReportsScreenContext } from "./api-types";
import { ReportsList } from "./reports-list";

/** Écran Rapports : la liste des rapports du site et la création à partir d'un modèle. */
export function ReportsScreen({ context, api }: { context: ReportsScreenContext; api?: ReportsApi }) {
  const defaultApi = useMemo(() => createReportsApi(context.siteId), [context.siteId]);
  const reports = api ?? defaultApi;
  return (
    <div className="min-w-0 space-y-4">
      {reports.demo && <DemoBanner what="Les rapports, leur historique et leur aperçu sont fictifs : rien n'est enregistré, produit ni envoyé." />}
      <ReportsList context={context} api={reports} />
    </div>
  );
}

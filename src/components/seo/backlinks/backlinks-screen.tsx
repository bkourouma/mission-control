"use client";

/**
 * Écran Backlinks : relevé À LA DEMANDE (payant, après confirmation du coût), cartes, courbe d'autorité et onglets.
 * La page n'appelle jamais DataForSEO d'elle-même : l'aperçu lit uniquement les données enregistrées.
 */
import { useState } from "react";
import { SectionHeader, Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { AnchorsPanel } from "./anchors-panel";
import { AuthorityChart } from "./authority-chart";
import { ComparisonPanel } from "./comparison-panel";
import { DiffPanel } from "./diff-panel";
import { DomainsTable } from "./domains-table";
import { KpiCards } from "./kpi-cards";
import { LinkGapPanel } from "./link-gap-panel";
import { LinksTable } from "./links-table";
import { EmptyState, LaunchNotice, LoadError, MethodNote, SuccessNotice } from "./notices";
import { ReclaimPanel } from "./reclaim-panel";
import { resolveTab, successMessage, TAB_LABELS, visibleTabs, type BacklinksTab } from "./screen-logic";
import { SurveyPanel } from "./survey-panel";
import { useBacklinks } from "./use-backlinks";

function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" role="status" aria-label="Chargement des backlinks">
      <Skeleton className="h-40 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export function BacklinksScreen({ siteId }: { siteId: string }) {
  const { overview, loading, refreshing, loadError, launching, launchNotice, lastResult, reload, launch, dismissResult } = useBacklinks(siteId);
  const [tab, setTab] = useState<BacklinksTab>("domaines");
  const base = useTabIds();

  const header = (
    <SectionHeader title="Backlinks" description="Les sites qui font un lien vers le vôtre, l'autorité estimée de votre domaine et son évolution." />
  );

  if (loadError && !overview) {
    return (
      <div className="space-y-4">
        {header}
        <LoadError message={loadError} onRetry={reload} />
      </div>
    );
  }
  if (loading || !overview) {
    return (
      <div className="space-y-4">
        {header}
        <Loading />
      </div>
    );
  }

  const latestId = overview.latest?.id ?? null;
  const active = resolveTab(tab, latestId !== null);
  const items: TabItem<BacklinksTab>[] = visibleTabs(latestId !== null).map((value) => ({ value, label: TAB_LABELS[value] }));

  return (
    <div className="space-y-5" aria-busy={refreshing || launching}>
      {header}
      <MethodNote />

      {lastResult && <SuccessNotice message={successMessage(lastResult)} onClose={dismissResult} />}
      {launchNotice && <LaunchNotice kind={launchNotice.kind} message={launchNotice.message} onReread={reload} rereading={refreshing} />}
      {loadError && <LoadError message={loadError} onRetry={reload} />}
      {!overview.configured && launchNotice?.kind !== "not_configured" && <LaunchNotice kind="not_configured" message="" onReread={reload} />}

      <SurveyPanel
        quote={overview.quote}
        configured={overview.configured}
        paused={overview.spend.paused}
        launching={launching}
        onLaunch={(body) => void launch(body)}
      />

      {overview.latest === null ? (
        <EmptyState domain={overview.domain} />
      ) : (
        <>
          <KpiCards latest={overview.latest} previous={overview.previous} distributions={overview.distributions} />
          <AuthorityChart siteId={siteId} series={overview.series} distributions={overview.distributions} />
        </>
      )}

      <div className="space-y-3">
        <Tabs base={base} label="Détail des backlinks" items={items} value={active} onChange={setTab} />
        <div {...tabPanelProps(base, active)} className="min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
          {active === "domaines" && latestId && <DomainsTable siteId={siteId} snapshotId={latestId} />}
          {active === "liens" && latestId && <LinksTable siteId={siteId} snapshotId={latestId} />}
          {active === "ancres" && overview.distributions && <AnchorsPanel siteId={siteId} distributions={overview.distributions} />}
          {active === "diff" && <DiffPanel siteId={siteId} diff={overview.diff} />}
          {active === "recuperer" && latestId && <ReclaimPanel siteId={siteId} />}
          {active === "concurrents" && <ComparisonPanel siteId={siteId} competitors={overview.competitors} />}
          {active === "ecart" && <LinkGapPanel siteId={siteId} />}
        </div>
      </div>
    </div>
  );
}

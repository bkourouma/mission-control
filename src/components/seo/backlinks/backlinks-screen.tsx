"use client";

/**
 * Écran Backlinks : relevé À LA DEMANDE (payant, après confirmation du coût), cartes, courbe d'autorité et onglets.
 * La page n'appelle jamais DataForSEO d'elle-même : l'aperçu lit uniquement les données enregistrées.
 */
import { Lightbulb, RefreshCw } from "lucide-react";
import { useState } from "react";
import { SPAM_WATCH_THRESHOLD } from "@/lib/seo/backlinks/toxicity";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { nextStep, resolveTab, successMessage, TAB_HELP, TAB_LABELS, visibleTabs, type BacklinksTab } from "./screen-logic";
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
  const [surveyOpen, setSurveyOpen] = useState(false);
  const base = useTabIds();

  if (loadError && !overview) {
    return <LoadError message={loadError} onRetry={reload} />;
  }
  if (loading || !overview) {
    return <Loading />;
  }

  const latestId = overview.latest?.id ?? null;
  const active = resolveTab(tab, latestId !== null);
  const items: TabItem<BacklinksTab>[] = visibleTabs(latestId !== null).map((value) => ({ value, label: TAB_LABELS[value] }));

  const step = overview.latest
    ? nextStep({
        brokenLinks: overview.distributions?.brokenBacklinks ?? null,
        spamAverage: overview.distributions?.spamScore ?? null,
        spamWatchFrom: SPAM_WATCH_THRESHOLD,
        lostDomains: overview.diff?.lostDomains ?? null,
      })
    : null;
  const stepTab = step?.tab && visibleTabs(true).includes(step.tab) ? step.tab : null;
  // Le panneau payant est replié quand des données existent ; il reste ouvert pendant un lancement ou après un échec.
  const surveyShown = overview.latest === null || surveyOpen || launching || launchNotice !== null;

  function openTab(value: BacklinksTab) {
    setTab(value);
    document.getElementById(`${base}-detail`)?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="space-y-5" aria-busy={refreshing || launching}>
      {lastResult && <SuccessNotice message={successMessage(lastResult)} onClose={dismissResult} />}
      {launchNotice && <LaunchNotice kind={launchNotice.kind} message={launchNotice.message} onReread={reload} rereading={refreshing} />}
      {loadError && <LoadError message={loadError} onRetry={reload} />}
      {!overview.configured && launchNotice?.kind !== "not_configured" && <LaunchNotice kind="not_configured" message="" onReread={reload} />}

      {overview.latest !== null && (
        <>
          <KpiCards latest={overview.latest} previous={overview.previous} distributions={overview.distributions} />
          {step && (
            <Alert
              variant="info"
              role="none"
              icon={<Lightbulb />}
              title="Que faire ensuite"
              action={
                stepTab ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => openTab(stepTab)}>
                    Voir « {TAB_LABELS[stepTab]} »
                  </Button>
                ) : null
              }
            >
              <p>{step.text}</p>
            </Alert>
          )}
          <Button type="button" variant="outline" aria-expanded={surveyShown} onClick={() => setSurveyOpen((v) => !v)} disabled={launching || launchNotice !== null}>
            <RefreshCw aria-hidden /> {surveyShown ? "Masquer le relevé" : "Actualiser mes backlinks"}
          </Button>
        </>
      )}

      {surveyShown && (
        <SurveyPanel
          quote={overview.quote}
          configured={overview.configured}
          paused={overview.spend.paused}
          launching={launching}
          onLaunch={(body) => void launch(body)}
        />
      )}

      {overview.latest === null ? <EmptyState domain={overview.domain} /> : <AuthorityChart siteId={siteId} series={overview.series} distributions={overview.distributions} />}

      <div id={`${base}-detail`} className="scroll-mt-32 space-y-3">
        <Tabs base={base} label="Détail des backlinks" items={items} value={active} onChange={setTab} className="lg:[&_[data-slot=scroll-row-content]]:w-full lg:[&_[role=tablist]]:flex-wrap" />
        <p className="type-body text-muted-foreground">{TAB_HELP[active]}</p>
        <div {...tabPanelProps(base, active)} className="min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {active === "domaines" && latestId && <DomainsTable siteId={siteId} snapshotId={latestId} />}
          {active === "liens" && latestId && <LinksTable siteId={siteId} snapshotId={latestId} />}
          {active === "ancres" && overview.distributions && <AnchorsPanel siteId={siteId} distributions={overview.distributions} />}
          {active === "diff" && <DiffPanel siteId={siteId} diff={overview.diff} />}
          {active === "recuperer" && latestId && <ReclaimPanel siteId={siteId} />}
          {active === "concurrents" && <ComparisonPanel siteId={siteId} competitors={overview.competitors} />}
          {active === "ecart" && <LinkGapPanel siteId={siteId} />}
        </div>
      </div>

      <MethodNote />
    </div>
  );
}

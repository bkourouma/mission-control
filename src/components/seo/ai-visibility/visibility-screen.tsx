"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { VisibilityOverviewDto, VisibilityPromptDto, VisibilityResultDetailDto } from "@/lib/seo/ai-visibility/api-types";
import { SectionHeader } from "../ui/section-header";
import { AiOverviewsPanel } from "./ai-overviews-panel";
import { AiReferralsPanel } from "./ai-referrals-panel";
import { AnswerDetail } from "./answer-detail";
import { BrandInsights } from "./brand-insights";
import { CitedDomains } from "./cited-domains";
import { createVisibilityApi, describeVisibilityError, type VisibilityApi } from "./api-source";
import { ExportButton } from "./export-button";
import { HistoryChart } from "./history-chart";
import { MatrixTable } from "./matrix-table";
import { PromptsPanel } from "./prompts-panel";
import { RunPanel } from "./run-panel";
import { SchedulePanel } from "./schedule-panel";
import { ScoreCards } from "./score-cards";
import { ShareOfVoice } from "./share-of-voice";

type Load = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; overview: VisibilityOverviewDto };

type DetailState = { phase: "none" } | { phase: "loading"; resultId: string } | { phase: "error"; resultId: string; message: string } | { phase: "ready"; resultId: string; detail: VisibilityResultDetailDto };

/**
 * Écran « Visibilité IA » d'un site. L'aperçu vient de `api` (injectable : démonstration, tests) ou de `initialOverview`
 * quand le serveur l'a déjà chargé.
 */
export function VisibilityScreen({ siteId, initialOverview, api: injected }: { siteId: string; initialOverview?: VisibilityOverviewDto; api?: VisibilityApi }) {
  const api = useMemo(() => injected ?? createVisibilityApi(siteId), [injected, siteId]);
  const [load, setLoad] = useState<Load>(initialOverview ? { phase: "ready", overview: initialOverview } : { phase: "loading" });
  const [detail, setDetail] = useState<DetailState>({ phase: "none" });
  const latest = useRef(0);

  const refresh = useCallback(
    async (silent: boolean) => {
      const ticket = ++latest.current;
      if (!silent) setLoad({ phase: "loading" });
      try {
        const overview = await api.overview();
        if (ticket === latest.current) setLoad({ phase: "ready", overview });
      } catch (e) {
        // Un échec d'actualisation silencieuse garde l'écran affiché tel quel.
        if (ticket === latest.current && !silent) setLoad({ phase: "error", message: describeVisibilityError(e) });
      }
    },
    [api],
  );

  useEffect(() => {
    if (!initialOverview) void refresh(false);
    // Chargement initial seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDetail = useCallback(
    async (resultId: string) => {
      setDetail({ phase: "loading", resultId });
      try {
        const d = await api.resultDetail(resultId);
        setDetail((cur) => (cur.phase !== "none" && cur.resultId === resultId ? { phase: "ready", resultId, detail: d } : cur));
      } catch (e) {
        setDetail((cur) => (cur.phase !== "none" && cur.resultId === resultId ? { phase: "error", resultId, message: describeVisibilityError(e) } : cur));
      }
    },
    [api],
  );

  if (load.phase === "loading") {
    return (
      <div className="space-y-4" aria-busy="true">
        <SectionHeader title="Visibilité IA" description="Découvrez si les assistants d'IA citent votre site." />
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Chargement de la visibilité IA…
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (load.phase === "error") {
    return (
      <div className="space-y-4">
        <SectionHeader title="Visibilité IA" description="Découvrez si les assistants d'IA citent votre site." />
        <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{load.message}</span>
          </p>
          <Button type="button" variant="outline" onClick={() => void refresh(false)} className="pointer-coarse:h-10">
            Réessayer
          </Button>
        </div>
      </div>
    );
  }

  const overview = load.overview;
  const latestRun = overview.run;
  const hasResults = latestRun !== null;

  const setPrompts = (prompts: VisibilityPromptDto[]) => {
    setLoad({ phase: "ready", overview: { ...overview, prompts } });
    // Le tableau et le devis dépendent des invites : relecture discrète de l'aperçu.
    void refresh(true);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Visibilité IA"
        description={`Les assistants d'IA citent-ils ${overview.site.domain} quand on leur pose vos questions ?`}
        actions={<ExportButton href={api.exportUrl(latestRun?.id)} disabled={!latestRun} />}
      />

      <p className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
        Les réponses viennent de modèles d&apos;IA qui consultent le web : elles peuvent être inexactes et varier d&apos;un relevé à l&apos;autre. Utilisez ces chiffres comme des tendances.
      </p>
      {overview.site.archived && (
        <p role="status" className="rounded-md border border-border bg-card p-3 text-sm">
          Ce site est archivé : vous pouvez consulter les relevés existants, mais plus en lancer.
        </p>
      )}

      <RunPanel overview={overview} api={api} onRunFinished={() => void refresh(true)} />
      <SchedulePanel siteId={siteId} />

      {hasResults && latestRun ? (
        <>
          <ScoreCards overall={overview.overall} byModel={overview.byModel} trend={overview.trend} models={overview.models} run={latestRun} previousRun={overview.previousRun} />
          <HistoryChart history={overview.history} />
          <MatrixTable rows={overview.matrix} models={overview.models} selectedResultId={detail.phase === "none" ? null : detail.resultId} onOpen={(id) => void openDetail(id)} />
          {detail.phase === "loading" && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Chargement de la réponse…
            </p>
          )}
          {detail.phase === "error" && (
            <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {detail.message}
            </p>
          )}
          {detail.phase === "ready" && <AnswerDetail detail={detail.detail} models={overview.models} siteDomain={overview.site.domain} onClose={() => setDetail({ phase: "none" })} />}
          <BrandInsights insights={overview.brandInsights ?? []} models={overview.models} />
          <ShareOfVoice rows={overview.shareOfVoice} />
        </>
      ) : (
        <section className="rounded-xl border border-dashed border-border p-6 text-center">
          <h2 className="text-base font-semibold">Aucun relevé pour le moment</h2>
          <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">
            Ajoutez quelques invites (les questions que vos clients poseraient à un assistant d&apos;IA), puis lancez un relevé : vous verrez ici si votre site est cité.
          </p>
        </section>
      )}

      {/* Aide aux sites : une section ajoutée ici s'affiche dans tous les cas, avec ou sans relevé. */}
      <CitedDomains summary={overview.citedDomains ?? { rows: [], totalAnswers: 0, runs: 0 }} />
      <AiOverviewsPanel siteId={siteId} />
      <AiReferralsPanel siteId={siteId} />

      <PromptsPanel prompts={overview.prompts} maxPrompts={overview.maxPrompts} archived={overview.site.archived} api={api} onChange={setPrompts} />
    </div>
  );
}

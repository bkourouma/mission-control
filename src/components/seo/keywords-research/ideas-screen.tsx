"use client";

import { ChevronDown, ChevronUp, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";
import { formatCount } from "@/components/seo/ui/format";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { marketName } from "@/lib/seo/keywords-research/reference-market";
import { IDEA_MODES, type IdeaMode, type KeywordFilter, type KeywordSearchParams } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { createKeywordsApi } from "./api-source";
import type { IdeasFetched, IdeasQuery, KeywordQuote, KeywordsApi, KeywordsScreenContext } from "./api-types";
import { ClusterTree } from "./cluster-tree";
import { findCluster } from "./cluster-logic";
import { IdeasActionBar } from "./ideas-actions";
import { countActiveFilters } from "./ideas-filters-logic";
import { IdeasFilters } from "./ideas-filters";
import {
  DEFAULT_IDEA_MODE,
  buildExportSource,
  emptyModeResults,
  ideasCountLabel,
  resultOriginLabel,
  restrictSelection,
  sameSearch,
  selectedIdeas,
  visibleIdeas,
  wideningOffer,
  widenIdeas,
  withResult,
  type IdeasSearch,
  type ModeResults,
  type WideningOffer,
} from "./ideas-screen-logic";
import { IdeasTable } from "./ideas-table";
import { locationLabel } from "./location-options";
import { PaaPanel } from "./paa-panel";
import { formatUsd } from "./keyword-format";
import { QuotePanel } from "./quote-panel";
import { SearchBar } from "./search-bar";
import { validateSearchInput } from "./search-bar-logic";
import { ThinMarketNotice, WidenedIdeasPanel } from "./thin-market-notice";
import { useQuotedRun } from "./use-quoted-run";

/** Une actualisation forcée ignore la copie en mémoire : le devis affiché est alors celui d'un appel payant. */
function quoteForDisplay(quote: KeywordQuote, force: boolean): KeywordQuote {
  return force && quote.fromCache ? { ...quote, fromCache: false } : quote;
}

const NO_FILTER: KeywordFilter = {};
const NO_SELECTION: ReadonlySet<string> = new Set<string>();

/** Recherche élargie au marché de référence, pour un mode : en cours, ou en échec. */
type WideningState = { mode: IdeaMode; phase: "running" } | { mode: IdeaMode; phase: "error"; error: unknown } | null;

/**
 * Écran Idées : un mot de départ, six modes de recherche (un résultat conservé par mode), groupes automatiques,
 * filtres locaux, table avec sélection et actions. Aucun appel payant sans confirmation du devis, sauf copie en mémoire.
 * Moins de 10 idées dans un pays (Côte d'Ivoire…) : l'écran l'explique et propose d'élargir au marché de référence de la
 * même langue (France pour le français), devis sur le bouton ; la recherche élargie ne part qu'au clic.
 */
export function IdeasScreen({
  context,
  api,
  initialSeed,
  initialMode,
}: {
  context: KeywordsScreenContext;
  api?: KeywordsApi;
  initialSeed?: string;
  /** Onglet ouvert au départ (paramètre `mode` de l'adresse) ; Large par défaut. */
  initialMode?: IdeaMode;
}) {
  const defaultApi = useMemo(() => createKeywordsApi(context.siteId), [context.siteId]);
  const keywords = api ?? defaultApi;
  const tabBase = useTabIds();

  const [mode, setMode] = useState<IdeaMode>(initialMode ?? DEFAULT_IDEA_MODE);
  const [search, setSearch] = useState<IdeasSearch | null>(null);
  const [results, setResults] = useState<ModeResults>(emptyModeResults);
  const [handled, setHandled] = useState<IdeasFetched | null>(null);
  const [filter, setFilter] = useState<KeywordFilter>(NO_FILTER);
  const [clusterId, setClusterId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [widened, setWidened] = useState<ModeResults>(emptyModeResults);
  const [widening, setWidening] = useState<WideningState>(null);
  const widenToken = useRef(0);

  const run = useQuotedRun<IdeasQuery, IdeasFetched>({
    quote: (query) => keywords.quoteIdeas(query),
    run: (query, force) => keywords.fetchIdeas(query, { force }),
  });
  const { state, params, ask, confirm, cancel } = run;

  // Un résultat reçu est rangé dans son mode ; la sélection repart de zéro (ajustement pendant le rendu, sans effet).
  if (state.phase === "done" && state.result !== handled) {
    setHandled(state.result);
    setResults((current) => withResult(current, state.result));
    setSelected(NO_SELECTION);
  }

  function startSearch(next: KeywordSearchParams, inMode: IdeaMode) {
    const nextSearch: IdeasSearch = { seed: next.query, locationCode: next.locationCode, languageCode: next.languageCode };
    if (!sameSearch(search, nextSearch)) {
      // Autre mot de départ, pays ou langue : les résultats des autres onglets ne le concernent plus.
      setResults(emptyModeResults());
      setSelected(NO_SELECTION);
      setClusterId(null);
      setWidened(emptyModeResults());
      setWidening(null);
      widenToken.current += 1;
    }
    setSearch(nextSearch);
    ask({ ...next, mode: inMode });
  }

  // Élargissement au marché de référence : UNE recherche, seulement sur ce clic ; une réponse tardive (autre recherche
  // lancée entre-temps) est ignorée.
  function widen(offer: WideningOffer, forMode: IdeaMode) {
    widenToken.current += 1;
    const token = widenToken.current;
    setWidening({ mode: forMode, phase: "running" });
    widenIdeas(keywords, offer).then(
      (fetched) => {
        if (widenToken.current !== token) return;
        setWidened((current) => withResult(current, fetched));
        setWidening(null);
      },
      (error: unknown) => {
        if (widenToken.current !== token) return;
        setWidening(isAbortError(error) ? null : { mode: forMode, phase: "error", error });
      },
    );
  }

  function searchInMode(inMode: IdeaMode, force = false) {
    if (!search) return;
    ask({ query: search.seed, locationCode: search.locationCode, languageCode: search.languageCode, mode: inMode }, { force });
  }

  // Arrivée avec ?mot= : le devis est demandé tout de suite ; l'appel payant attend la confirmation.
  const startRef = useRef(startSearch);
  useEffect(() => {
    startRef.current = startSearch;
  });
  useEffect(() => {
    if (!initialSeed) return;
    const checked = validateSearchInput({ query: initialSeed, locationCode: context.locationCode, languageCode: context.languageCode });
    if (checked.ok) startRef.current(checked.params, initialMode ?? DEFAULT_IDEA_MODE);
  }, [initialSeed, initialMode, context.locationCode, context.languageCode]);

  const result = results[mode];
  const offer = useMemo(() => (result ? wideningOffer(result) : null), [result]);
  const widenedResult = widened[mode];
  // Groupes calculés par le serveur ; calcul local de repli s'il n'en a pas fourni.
  const clusters = useMemo(() => (result ? (result.clusters ?? keywords.groupIdeas(result.ideas)) : []), [result, keywords]);
  const cluster = clusterId ? findCluster(clusters, clusterId) : null;
  const visible = useMemo(() => (result ? visibleIdeas(result.ideas, filter, cluster) : []), [result, filter, cluster]);
  const effectiveSelected = useMemo(() => restrictSelection(selected, visible), [selected, visible]);
  const chosen = useMemo(() => selectedIdeas(visible, effectiveSelected), [visible, effectiveSelected]);

  const busy = state.phase === "quoting" || state.phase === "running";
  const forThisMode = params?.mode === mode;
  const activeFilters = countActiveFilters(filter);
  const canReset = activeFilters > 0 || clusterId !== null;
  const modeInfo = IDEA_MODES.find((m) => m.id === mode) ?? IDEA_MODES[0];

  const tabs: TabItem<IdeaMode>[] = IDEA_MODES.map((m) => {
    const r = results[m.id];
    return { value: m.id, label: m.label, badge: r ? formatCount(r.ideas.length) : undefined };
  });

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        title="Idées de mots-clés"
        description="Partez d’un mot-clé et trouvez des idées proches, des questions ou des suggestions, regroupées par thème et filtrables."
      />

      {keywords.demo && <DemoBanner what="Les idées affichées sont fictives : aucune recherche réelle n’est faite et rien n’est facturé." />}

      <Panel title="Votre recherche">
        <SearchBar
          defaultQuery={initialSeed ?? ""}
          defaultLocationCode={context.locationCode}
          defaultLanguageCode={context.languageCode}
          submitLabel="Chercher des idées"
          placeholder="Ex. : chaussures de running"
          busy={busy}
          onSubmit={(next) => startSearch(next, mode)}
        />
      </Panel>

      <div className="min-w-0 space-y-3">
        <Tabs base={tabBase} label="Modes de recherche d’idées" items={tabs} value={mode} onChange={setMode} />

        <div {...tabPanelProps(tabBase, mode)} className="min-w-0 space-y-4 outline-none">
          <p className="text-sm text-muted-foreground">{modeInfo.description}</p>

          <div aria-live="polite" className="min-w-0 space-y-3">
            {forThisMode && state.phase === "quoting" && (
              <p role="status" className="text-sm text-muted-foreground">
                Calcul du coût de la recherche…
              </p>
            )}
            {forThisMode && state.phase === "confirm" && (
              <QuotePanel
                quote={quoteForDisplay(state.quote, state.force)}
                notice={state.notice}
                confirmLabel={`Chercher en mode ${modeInfo.label}`}
                onConfirm={confirm}
                onForce={params ? () => ask(params, { force: true }) : undefined}
                onCancel={cancel}
                siteId={context.siteId}
              />
            )}
            {forThisMode && state.phase === "running" && (
              <div role="status" aria-busy="true" className="space-y-3">
                <p className="text-sm text-muted-foreground">Recherche en cours…</p>
                {!result && <Skeleton className="h-40 rounded-xl" />}
              </div>
            )}
            {forThisMode && state.phase === "error" && !isAbortError(state.error) && (
              <div className="space-y-2">
                <ServiceNotice error={state.error} service="labs" siteId={context.siteId} />
                <Button type="button" variant="outline" size="sm" onClick={() => params && ask(params)}>
                  Réessayer
                </Button>
              </div>
            )}
          </div>

          {!result && !(forThisMode && busy) && !(forThisMode && (state.phase === "confirm" || (state.phase === "error" && !isAbortError(state.error)))) && (
            <section aria-label={`Mode ${modeInfo.label}`} className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-4 sm:p-6">
              {search ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Pas encore de résultat dans ce mode pour « {search.seed} ».
                  </p>
                  <Button type="button" disabled={busy} onClick={() => searchInMode(mode)}>
                    <Search aria-hidden />
                    Chercher en mode {modeInfo.label}
                  </Button>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Saisissez un mot de départ ci-dessus, puis lancez la recherche : le coût vous est indiqué avant tout appel payant.</p>
              )}
            </section>
          )}

          {result && (
            <div className="min-w-0 space-y-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 space-y-0.5">
                  <p role="status" className="text-sm font-medium tabular-nums">
                    {ideasCountLabel(visible.length, result.ideas.length, result.total)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {resultOriginLabel(result)} · mot de départ « {result.seed} »
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canReset && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setFilter(NO_FILTER);
                        setClusterId(null);
                      }}
                    >
                      Réinitialiser
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => searchInMode(mode, true)}>
                    <RefreshCw aria-hidden />
                    Actualiser (≈ {formatUsd(result.estimatedCostUsd)})
                  </Button>
                </div>
              </div>

              {offer && !widenedResult && (
                <ThinMarketNotice
                  offer={offer}
                  onWiden={() => widen(offer, mode)}
                  busy={widening?.mode === mode && widening.phase === "running"}
                  error={widening?.mode === mode && widening.phase === "error" ? widening.error : null}
                  siteId={context.siteId}
                />
              )}

              <div className="grid min-w-0 items-start gap-4 2xl:grid-cols-[19rem_minmax(0,1fr)]">
                <section aria-label="Groupes de mots-clés" className="min-w-0 rounded-xl border border-border bg-card">
                  <div className="flex items-center justify-between gap-2 p-3 2xl:hidden">
                    <h3 className="text-sm font-medium">Groupes{cluster ? ` · ${cluster.label}` : ""}</h3>
                    <Button type="button" variant="outline" size="sm" aria-expanded={groupsOpen} onClick={() => setGroupsOpen((o) => !o)}>
                      {groupsOpen ? "Replier" : "Afficher"}
                      {groupsOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                    </Button>
                  </div>
                  <div className={cn("p-3 pt-0 2xl:block 2xl:p-3", groupsOpen ? "block" : "hidden")}>
                    <ClusterTree clusters={clusters} selectedId={cluster?.id ?? null} onSelect={(next) => setClusterId(next ? next.id : null)} />
                  </div>
                </section>

                <div className="min-w-0 space-y-4">
                  <IdeasFilters value={filter} onChange={setFilter} />
                  <IdeasTable ideas={visible} selected={effectiveSelected} onSelectionChange={setSelected} />
                  <IdeasActionBar
                    api={keywords}
                    context={context}
                    selected={chosen}
                    source={buildExportSource(result, filter)}
                    filteredCount={visible.length}
                  />
                </div>
              </div>

              {widenedResult && (
                <WidenedIdeasPanel result={widenedResult} marketLabel={marketName(widenedResult.locationCode)?.name ?? locationLabel(widenedResult.locationCode)} />
              )}
            </div>
          )}
        </div>
      </div>

      <PaaPanel api={keywords} context={context} />
    </div>
  );
}

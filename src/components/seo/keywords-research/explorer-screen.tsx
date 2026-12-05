"use client";

import { Lightbulb, LineChart, PenLine, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { estimateKeywordCardCost } from "@/lib/seo/keywords-research/cost";
import type { HandoffTarget, KeywordSearchParams } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import type { KeywordCardData, KeywordHandoffResult, KeywordQuote, KeywordsApi, KeywordsScreenContext } from "./api-types";
import { createKeywordsApi } from "./api-source";
import { EXAMPLE_KEYWORDS, RECENT_STORAGE_KEY, addRecent, browserStorage, ideasHref, parseRecents, refreshLabel, saveRecents } from "./explorer-logic";
import { dataDateLabel } from "./keyword-format";
import { KeywordOverviewCards } from "./keyword-overview-cards";
import { languageLabel, locationLabel } from "./location-options";
import { QuotePanel } from "./quote-panel";
import { SearchBar } from "./search-bar";
import { validateSearchInput } from "./search-bar-logic";
import { SerpTop10Table } from "./serp-table";
import { useQuotedRun } from "./use-quoted-run";

type HandoffState =
  | { phase: "idle" }
  | { phase: "sending"; target: HandoffTarget }
  | { phase: "done"; target: HandoffTarget; result: KeywordHandoffResult }
  | { phase: "error"; target: HandoffTarget; error: unknown };

const HANDOFF_LABELS: Record<HandoffTarget, { label: string; busy: string }> = {
  writing: { label: "Rédiger un contenu", busy: "Envoi vers la rédaction…" },
  tracking: { label: "Suivre les positions", busy: "Envoi vers le suivi…" },
  supervisor_blog: { label: "Ajouter au blog (Superviseur)", busy: "Envoi vers le superviseur…" },
};

const recentListeners = new Set<() => void>();

function subscribeRecents(listener: () => void): () => void {
  recentListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    recentListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Contenu brut des mots-clés récents (chaîne : valeur stable entre deux lectures) ; null si le stockage est indisponible. */
function readRecentsRaw(): string | null {
  try {
    return browserStorage()?.getItem(RECENT_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Devis tel que présenté pour une actualisation forcée : la copie en mémoire est ignorée, le coût complet s'applique. */
function quoteForDisplay(quote: KeywordQuote, force: boolean): KeywordQuote {
  return force && quote.fromCache ? { ...quote, fromCache: false } : quote;
}

/**
 * Écran Explorer : recherche d'un mot-clé, devis avant tout appel payant, fiche, dix premiers résultats et actions.
 * Les mots-clés récents sont mémorisés dans ce navigateur (facultatif : l'écran fonctionne sans).
 */
export function ExplorerScreen({ context, api, initialQuery }: { context: KeywordsScreenContext; api?: KeywordsApi; initialQuery?: string }) {
  const defaultApi = useMemo(() => createKeywordsApi(context.siteId), [context.siteId]);
  const keywords = api ?? defaultApi;
  const siteExamples = context.exampleQueries && context.exampleQueries.length > 0 ? context.exampleQueries : null;
  const examples = siteExamples ?? EXAMPLE_KEYWORDS;

  const run = useQuotedRun<KeywordSearchParams, KeywordCardData>({
    quote: (params) => keywords.quoteCard(params),
    run: (params, force) => keywords.fetchCard(params, { force }),
  });
  const { state, params, ask, confirm, cancel } = run;

  const recentsRaw = useSyncExternalStore(subscribeRecents, readRecentsRaw, () => null);
  const recents = useMemo(() => parseRecents(recentsRaw), [recentsRaw]);
  const [bar, setBar] = useState({ key: 0, query: initialQuery ?? "" });
  const [lastCard, setLastCard] = useState<KeywordCardData | null>(null);
  const [handoff, setHandoff] = useState<HandoffState>({ phase: "idle" });

  // Dernière fiche affichée : conservée quand on annule une actualisation.
  if (state.phase === "done" && state.result !== lastCard) setLastCard(state.result);

  const remember = useCallback((keyword: string) => {
    saveRecents(browserStorage(), addRecent(parseRecents(readRecentsRaw()), keyword));
    recentListeners.forEach((listener) => listener());
  }, []);

  const search = useCallback(
    (next: KeywordSearchParams) => {
      remember(next.query);
      setHandoff({ phase: "idle" });
      ask(next);
    },
    [ask, remember],
  );

  // Arrivée avec ?mot= : le devis est demandé tout de suite ; l'appel payant attend la confirmation.
  useEffect(() => {
    if (!initialQuery) return;
    const checked = validateSearchInput({ query: initialQuery, locationCode: context.locationCode, languageCode: context.languageCode });
    if (!checked.ok) return;
    remember(checked.params.query);
    ask(checked.params);
  }, [initialQuery, context.locationCode, context.languageCode, ask, remember]);

  function searchKeyword(keyword: string) {
    const checked = validateSearchInput({
      query: keyword,
      locationCode: params?.locationCode ?? context.locationCode,
      languageCode: params?.languageCode ?? context.languageCode,
    });
    if (!checked.ok) return;
    setBar((b) => ({ key: b.key + 1, query: checked.params.query }));
    search(checked.params);
  }

  async function sendHandoff(target: HandoffTarget, card: KeywordCardData) {
    setHandoff({ phase: "sending", target });
    try {
      const result = await keywords.sendHandoff({
        to: target,
        keyword: card.overview.query,
        locationCode: card.overview.locationCode,
        languageCode: card.overview.languageCode,
      });
      setHandoff({ phase: "done", target, result });
    } catch (error) {
      if (!isAbortError(error)) setHandoff({ phase: "error", target, error });
      else setHandoff({ phase: "idle" });
    }
  }

  const busy = state.phase === "quoting" || state.phase === "running";
  const showCard = lastCard !== null && (state.phase === "done" || state.phase === "idle");
  const card = showCard ? lastCard : null;
  const cardLocation = card ? `${locationLabel(card.overview.locationCode)} · ${languageLabel(card.overview.languageCode)}` : "";

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader title="Explorer un mot-clé" description="Obtenez la fiche d’un mot-clé : volume de recherche, difficulté, tendance et dix premiers résultats de Google." />

      {keywords.demo && <DemoBanner what="Les chiffres affichés sont fictifs : aucune recherche réelle n’est faite et rien n’est facturé." />}

      <Panel title="Votre recherche">
        <SearchBar
          key={bar.key}
          defaultQuery={bar.query}
          defaultLocationCode={params?.locationCode ?? context.locationCode}
          defaultLanguageCode={params?.languageCode ?? context.languageCode}
          submitLabel="Rechercher"
          busy={busy}
          onSubmit={search}
          extra={
            <div className="space-y-3">
              {recents.length > 0 && (
                <div className="space-y-1.5">
                  <p id="explorer-recents" className="text-xs font-medium text-muted-foreground">
                    Recherches récentes
                  </p>
                  <ul aria-labelledby="explorer-recents" className="flex min-w-0 flex-wrap gap-1.5">
                    {recents.map((keyword) => (
                      <li key={keyword} className="min-w-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => searchKeyword(keyword)}
                          className="max-w-full truncate rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 pointer-coarse:min-h-10"
                        >
                          {keyword}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <details className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-sm">
                <summary className="cursor-pointer font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:py-2">
                  Que tape-t-on dans Google ?
                </summary>
                <div className="mt-2 space-y-1.5 text-muted-foreground">
                  <p>Saisissez les mots que vos clients tapent vraiment : un produit, un besoin ou une question, sans phrase complète.</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    <li>Deux à quatre mots suffisent (« chaussures de running femme »).</li>
                    <li>Utilisez le vocabulaire du quotidien plutôt que le jargon de votre métier.</li>
                    <li>Choisissez le pays et la langue de vos clients : les chiffres changent d’un pays à l’autre.</li>
                  </ul>
                </div>
              </details>
            </div>
          }
        />
      </Panel>

      <div aria-live="polite" className="min-w-0 space-y-4">
        {state.phase === "quoting" && (
          <p role="status" className="text-sm text-muted-foreground">
            Calcul du coût de la recherche…
          </p>
        )}

        {state.phase === "confirm" && (
          <QuotePanel
            quote={quoteForDisplay(state.quote, state.force)}
            notice={state.notice}
            confirmLabel={state.force ? "Actualiser la fiche" : "Lancer la recherche"}
            siteId={context.siteId}
            onConfirm={confirm}
            onCancel={cancel}
          />
        )}

        {state.phase === "running" && (
          <div role="status" className="space-y-3" aria-busy="true">
            <p className="text-sm text-muted-foreground">Recherche en cours…</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-24 rounded-xl" />
              ))}
            </div>
          </div>
        )}

        {state.phase === "error" && !isAbortError(state.error) && (
          <div className="space-y-2">
            <ServiceNotice error={state.error} service="labs" siteId={context.siteId} />
            {params && (
              <Button type="button" variant="outline" onClick={() => ask(params)}>
                Réessayer
              </Button>
            )}
          </div>
        )}

        {state.phase === "idle" && !card && (
          <section aria-label="Pour commencer" className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-4 sm:p-6">
            <h2 className="text-base font-semibold">Quel mot-clé voulez-vous explorer ?</h2>
            <p className="max-w-prose text-sm text-muted-foreground">
              Saisissez un mot-clé ci-dessus pour découvrir combien de personnes le recherchent, s’il est facile à positionner et qui occupe aujourd’hui le haut de la page de Google. {siteExamples ? "Vous pouvez aussi essayer une requête de votre site :" : "Vous pouvez aussi essayer :"}
            </p>
            <ul className="flex min-w-0 flex-wrap gap-2">
              {examples.map((example) => (
                <li key={example} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => searchKeyword(example)}
                    className="max-w-full truncate rounded-full border border-border bg-card px-3 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {card && (
          <div className="min-w-0 space-y-4">
            <Panel
              title={card.overview.query}
              description={`${cardLocation}${card.fromCache ? ` · ${dataDateLabel(card.overview.collectedAt)}` : ""}`}
              actions={
                card.fromCache ? (
                  <Button type="button" variant="outline" disabled={busy} onClick={() => params && ask(params, { force: true })}>
                    <RefreshCw aria-hidden />
                    {refreshLabel(estimateKeywordCardCost().usd)}
                  </Button>
                ) : undefined
              }
            >
              <KeywordOverviewCards overview={card.overview} fromCache={card.fromCache} />

              <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-3">
                <Link href={ideasHref(context.siteId, card.overview.query)} className={cn(buttonVariants({ variant: "default" }))}>
                  <Lightbulb aria-hidden />
                  Voir les idées
                </Link>
                {(["writing", "tracking", "supervisor_blog"] as const).map((target) => (
                  <Button
                    key={target}
                    type="button"
                    variant="outline"
                    disabled={handoff.phase === "sending"}
                    onClick={() => void sendHandoff(target, card)}
                  >
                    {target === "writing" ? <PenLine aria-hidden /> : target === "supervisor_blog" ? <Sparkles aria-hidden /> : <LineChart aria-hidden />}
                    {handoff.phase === "sending" && handoff.target === target ? HANDOFF_LABELS[target].busy : HANDOFF_LABELS[target].label}
                  </Button>
                ))}
              </div>

              {handoff.phase === "done" && (
                <p role="status" className="rounded-md border border-border bg-muted/40 p-2 text-sm">
                  {handoff.result.message}{" "}
                  {handoff.result.href && (
                    <Link href={handoff.result.href} className="font-medium underline underline-offset-2">
                      {handoff.target === "writing"
                        ? "Ouvrir la rédaction"
                        : handoff.target === "supervisor_blog"
                          ? "Ouvrir le superviseur SEO"
                          : "Ouvrir le suivi des positions"}
                    </Link>
                  )}
                </p>
              )}
              {handoff.phase === "error" && <ServiceNotice error={handoff.error} service="labs" siteId={context.siteId} />}
            </Panel>

            <Panel
              title={card.serp.rows.length >= 10 ? "Les dix premiers résultats de Google" : `Les ${card.serp.rows.length} premiers résultats de Google`}
              description={`Les pages qui occupent aujourd’hui le haut de la page pour ce mot-clé · ${dataDateLabel(card.serp.collectedAt)}`}
            >
              <SerpTop10Table serp={card.serp} />
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}

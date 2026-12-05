"use client";

/**
 * Écart de mots-clés (Labs, payant à la demande) : choix de 1 à 5 concurrents et de la taille, estimation du coût
 * AVANT le lancement (GET, jamais facturé), puis résultat filtrable par catégorie.
 */
import { Check, Plus, X } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { formatCount } from "@/components/seo/ui/format";
import { DEFAULT_GAP_LIMIT, GAP_CATEGORY_HELP, GAP_LIMITS, type CompetitorRef, type CompetitorsSiteInfo, type GapData } from "@/lib/seo/competitors-types";
import { KEYWORD_GAP_CATEGORIES, KEYWORD_GAP_LABELS } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import {
  addFreeDomain,
  coverageNotes,
  filterGapRows,
  gapCoverageSentence,
  gapQueryString,
  MAX_GAP_COMPETITORS_PICK,
  serpFallbackReasonSentence,
  shouldOfferSerpFallback,
  toggleDomain,
  type GapFilter,
} from "./gap-logic";
import { GapTable } from "./gap-table";
import { freshnessSentence } from "./labs-logic";
import { LabsLauncher, LabsStatusNotice } from "./labs-notice";
import { SerpGapFallback } from "./serp-gap-panel";
import { formatUsd } from "./usd";
import { useLabs } from "./use-labs";

const DEFAULT_PICK = 3;

function CategoryPills({ data, filter, onFilter }: { data: GapData; filter: GapFilter; onFilter: (f: GapFilter) => void }) {
  const total = data.rows.length;
  const pill = (active: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
      active ? "border-primary bg-primary/15 font-semibold text-foreground" : "border-border text-muted-foreground hover:text-foreground",
    );
  return (
    <div className="relative flex flex-wrap items-center gap-2" role="group" aria-label="Filtrer par catégorie">
      <button type="button" aria-pressed={filter === "all"} onClick={() => onFilter("all")} className={pill(filter === "all")}>
        {filter === "all" ? <Check className="size-3" aria-hidden /> : null}
        Tous <span className="tabular-nums">{formatCount(total)}</span>
      </button>
      {KEYWORD_GAP_CATEGORIES.map((cat) => (
        <span key={cat} className="inline-flex items-center">
          <button type="button" aria-pressed={filter === cat} onClick={() => onFilter(filter === cat ? "all" : cat)} className={pill(filter === cat)}>
            {filter === cat ? <Check className="size-3" aria-hidden /> : null}
            {KEYWORD_GAP_LABELS[cat]} <span className="tabular-nums">{formatCount(data.counts[cat])}</span>
          </button>
          <InfoTip label={KEYWORD_GAP_LABELS[cat]} text={GAP_CATEGORY_HELP[cat]} />
        </span>
      ))}
    </div>
  );
}

export function KeywordGapPanel({ siteId, site, competitors, trackedQueries }: { siteId: string; site: CompetitorsSiteInfo; competitors: CompetitorRef[]; trackedQueries: string[] }) {
  const limitId = useId();
  const freeId = useId();
  const freeErrorId = useId();

  const [selected, setSelected] = useState<string[]>(() => competitors.slice(0, DEFAULT_PICK).map((c) => c.domain));
  const [limit, setLimit] = useState<number>(DEFAULT_GAP_LIMIT);
  const [free, setFree] = useState("");
  const [pickError, setPickError] = useState<string | null>(null);
  const [filter, setFilter] = useState<GapFilter>("all");

  const base = `/api/seo/${encodeURIComponent(siteId)}/concurrents/ecart`;
  const getUrl = selected.length > 0 ? `${base}?${gapQueryString(selected, limit)}` : null;
  const { envelope, loading, launching, error, launch } = useLabs<GapData>(getUrl, base, { debounceMs: 400 });

  const trackedDomains = useMemo(() => new Set(competitors.map((c) => c.domain)), [competitors]);
  const extras = selected.filter((d) => !trackedDomains.has(d));
  const atMax = selected.length >= MAX_GAP_COMPETITORS_PICK;

  function apply(result: { list: string[]; error?: string }) {
    setSelected(result.list);
    setPickError(result.error ?? null);
    setFilter("all");
  }

  function onAddFree(event: FormEvent) {
    event.preventDefault();
    if (!free.trim()) return;
    const result = addFreeDomain(selected, free, site.domain);
    apply(result);
    if (!result.error) setFree("");
  }

  async function onLaunch(refresh: boolean) {
    if (selected.length === 0) return;
    const result = await launch({ concurrents: selected, limite: limit, ...(refresh ? { actualiser: true } : {}) });
    if (result?.chargedUsd != null && result.chargedUsd > 0) toast.success(`Écart analysé : ${formatUsd(result.chargedUsd)} facturés.`);
    else if (result?.status === "ready") toast.success("Écart de mots-clés disponible.");
  }

  const data = envelope?.data ?? null;
  const stale = envelope !== null && data !== null && !envelope.fresh;
  const freshness = envelope ? freshnessSentence(envelope) : "";
  const rows = useMemo(() => (data ? filterGapRows(data.rows, filter) : []), [data, filter]);
  const notes = data ? coverageNotes(data.coverage) : [];
  const offerFallback = shouldOfferSerpFallback(envelope, error);

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-xl border border-border bg-card p-4" aria-label="Choix de la comparaison">
        <p className="text-sm">
          <span className="text-muted-foreground">Votre site, toujours inclus : </span>
          <strong className="font-medium">{site.domain}</strong>
        </p>

        <fieldset className="space-y-2" disabled={launching}>
          <legend className="text-xs text-muted-foreground">
            Concurrents à comparer ({selected.length} sur {MAX_GAP_COMPETITORS_PICK} au plus)
          </legend>
          {competitors.length === 0 && extras.length === 0 ? <p className="text-sm text-muted-foreground">Aucun concurrent suivi : saisissez un domaine ci-dessous.</p> : null}
          <ul className="grid gap-x-4 sm:grid-cols-2">
            {competitors.map((c) => {
              const checked = selected.includes(c.domain);
              return (
                <li key={c.id}>
                  <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-10">
                    <Checkbox
                      checked={checked}
                      disabled={!checked && atMax}
                      onCheckedChange={() => apply(toggleDomain(selected, c.domain))}
                      aria-label={`Comparer avec ${c.domain}`}
                    />
                    <span className="min-w-0 truncate">{c.name ? `${c.name} (${c.domain})` : c.domain}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {extras.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label="Domaines saisis">
              {extras.map((d) => (
                <li key={d} className="inline-flex items-center gap-1 rounded-full border border-border py-0.5 pr-0.5 pl-3 text-sm">
                  {d}
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Retirer ${d} de la comparaison`} className="pointer-coarse:size-10" onClick={() => apply(toggleDomain(selected, d))}>
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          <form onSubmit={onAddFree} noValidate className="space-y-1 pt-1">
            <label htmlFor={freeId} className="block text-xs text-muted-foreground">
              Ajouter un autre domaine
            </label>
            <div className="flex max-w-md gap-2">
              <Input
                id={freeId}
                value={free}
                onChange={(e) => {
                  setFree(e.target.value);
                  setPickError(null);
                }}
                placeholder="concurrent.com"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                disabled={atMax}
                aria-invalid={pickError ? true : undefined}
                aria-describedby={pickError ? freeErrorId : undefined}
                className="min-w-0 flex-1 pointer-coarse:h-10"
              />
              <Button type="submit" variant="outline" disabled={atMax || !free.trim()}>
                <Plus aria-hidden /> Ajouter
              </Button>
            </div>
            {pickError ? (
              <p id={freeErrorId} role="alert" className="text-xs text-destructive">
                {pickError}
              </p>
            ) : atMax ? (
              <p className="text-xs text-muted-foreground">Maximum atteint : décochez un concurrent pour en ajouter un autre.</p>
            ) : null}
          </form>
        </fieldset>

        <div className="max-w-xs">
          <label htmlFor={limitId} className="mb-1 block text-xs text-muted-foreground">
            Mots-clés analysés par domaine (les plus recherchés ; un appel par domaine)
          </label>
          <NativeSelect
            id={limitId}
            value={limit}
            disabled={launching}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setFilter("all");
            }}
          >
            {GAP_LIMITS.map((n) => (
              <option key={n} value={n}>
                {formatCount(n)} mots-clés par domaine
              </option>
            ))}
          </NativeSelect>
        </div>
      </section>

      <div aria-live="polite" aria-busy={loading || launching} className="space-y-4">
        {selected.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Choisissez au moins un concurrent : le coût de l&apos;analyse s&apos;affichera ici avant tout lancement.</p>
        ) : loading ? (
          <div className="space-y-3" role="status" aria-label="Chargement de l'estimation">
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        ) : (
          <>
            <LabsStatusNotice envelope={envelope} error={error} />

            {envelope && !data && envelope.status === "needs_call" ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                Cette comparaison n&apos;a pas encore été analysée. Lancez-la ci-dessous : le coût vous est indiqué avant l&apos;appel.
              </p>
            ) : null}

            {stale ? (
              <div role="status" className="rounded-xl border border-high/40 bg-high/10 px-4 py-3 text-sm text-muted-foreground">
                <strong className="font-medium text-high">Plus à jour.</strong> {freshness || "Ces données datent de plus de 30 jours."} Relancez l&apos;analyse pour les renouveler.
              </div>
            ) : null}

            <LabsLauncher envelope={envelope} launching={launching} loading={loading} launchLabel="Analyser l'écart" onLaunch={(refresh) => void onLaunch(refresh)} />

            {data ? (
              <section className="space-y-3" aria-label="Résultat de l'écart de mots-clés">
                <p className="text-sm">
                  {gapCoverageSentence(data)}.{" "}
                  {!stale && freshness ? <span className="text-xs text-muted-foreground">{freshness}</span> : null}
                </p>
                {notes.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground" aria-label="Limites de la comparaison">
                    {notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}
                <CategoryPills data={data} filter={filter} onFilter={setFilter} />
                <GapTable
                  siteId={siteId}
                  site={data.site}
                  competitors={data.competitors}
                  rows={rows}
                  trackedQueries={trackedQueries}
                  exportFileName={`ecart-${data.site}-${filter}`}
                />
              </section>
            ) : null}

            {offerFallback ? <SerpGapFallback siteId={siteId} competitors={selected} trackedQueries={trackedQueries} reason={serpFallbackReasonSentence(envelope)} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

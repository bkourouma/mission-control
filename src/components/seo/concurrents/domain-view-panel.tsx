"use client";

/**
 * Vue d'un domaine (Labs, payant à la demande) : choix du domaine, lecture du cache sans frais (GET), lancement par bouton (POST).
 * Les colonnes des tableaux sont définies ici, dans un composant client (DataTable n'accepte pas de fonctions venues du serveur).
 */
import { ExternalLink, Search } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { CompetitorRef, CompetitorsSiteInfo, DomainKeywordStat, DomainPageStat, DomainViewData } from "@/lib/seo/competitors-types";
import { KEYWORD_INTENT_LABELS } from "@/lib/seo/rank-types";
import { parseDomainInput } from "./gap-logic";
import { LabsLauncher, LabsStatusNotice } from "./labs-notice";
import { displayUrl, freshnessSentence, sharesOf } from "./labs-logic";
import { formatUsd } from "./usd";
import { useLabs } from "./use-labs";

const OTHER = "__autre__";

/** Barres horizontales simples : libellé, barre proportionnelle, valeur et part. L'information est aussi portée par le texte. */
function Bars({ title, rows, note, help }: { title: string; rows: Array<{ id: string; label: string; value: number; share: number }>; note?: string; help?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="relative rounded-xl border border-border bg-card" aria-label={title}>
      <header className="flex items-center gap-1 border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {help ? <InfoTip label={title} text={help} /> : null}
      </header>
      <ul className="divide-y divide-border/60">
        {rows.map((row) => (
          <li key={row.id} className="relative px-4 py-2">
            <span aria-hidden className="absolute inset-y-1 left-2 rounded-md bg-primary/15" style={{ width: `calc(${(row.value / max) * 100}% - 1rem)` }} />
            <div className="relative flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate" title={row.label}>
                {row.label}
              </span>
              <span className="shrink-0 tabular-nums">
                {formatCount(row.value)} <span className="text-muted-foreground">({formatPercent(row.share, 0)})</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {note ? <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{note}</p> : null}
    </section>
  );
}

function ExternalUrl({ url }: { url: string }) {
  const href = safeHttpUrl(url);
  const text = displayUrl(url);
  if (!href) return <span title={url}>{text}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={url}
      className="inline-flex min-h-6 max-w-full items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11"
    >
      <span className="min-w-0 truncate">{text}</span>
      <ExternalLink className="size-3 shrink-0" aria-hidden />
      <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
    </a>
  );
}

const PAGE_COLUMNS: DataColumn<DomainPageStat>[] = [
  { key: "url", header: "Page", accessor: (r) => r.url, render: (r) => <ExternalUrl url={r.url} />, className: "max-w-[14rem] sm:max-w-md" },
  { key: "keywords", header: "Mots-clés", numeric: true, accessor: (r) => r.keywords },
  { key: "traffic", header: "Trafic", numeric: true, accessor: (r) => r.traffic, render: (r) => formatCount(r.traffic) },
  { key: "best", header: "Meilleure position", numeric: true, accessor: (r) => r.bestPosition, render: (r) => formatPosition(r.bestPosition, 0), hideOnMobile: true },
];

const KEYWORD_COLUMNS: DataColumn<DomainKeywordStat>[] = [
  { key: "keyword", header: "Mot-clé", accessor: (r) => r.keyword, className: "max-w-[12rem] break-words sm:max-w-sm" },
  { key: "position", header: "Position", numeric: true, accessor: (r) => r.position, render: (r) => formatPosition(r.position, 0) },
  { key: "volume", header: "Volume", numeric: true, accessor: (r) => r.volume, render: (r) => formatCount(r.volume), hideOnMobile: true },
  { key: "traffic", header: "Trafic", numeric: true, accessor: (r) => r.traffic, render: (r) => formatCount(r.traffic) },
  { key: "intent", header: "Intention", accessor: (r) => (r.intent ? KEYWORD_INTENT_LABELS[r.intent] : null), hideOnMobile: true },
];

function Results({ data }: { data: DomainViewData }) {
  const bucketShares = sharesOf(data.buckets.map((b) => b.count));
  const buckets = data.buckets.map((b, i) => ({ id: b.id, label: b.label, value: b.count, share: bucketShares[i] ?? 0 }));
  const intents = data.intents.map((i) => ({ id: i.intent, label: i.label, value: i.keywords, share: i.share }));
  const fmtUsd = (v: number | null) => (v === null ? "—" : `${formatCount(v)} $`);

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Trafic organique estimé" value={formatCount(data.estimatedTraffic, { compact: true })} hint="Visites par mois" help="Nombre de visites mensuelles que le domaine reçoit, d'après ses positions dans Google (estimation)." />
        <KpiCard
          label="Mots-clés organiques"
          value={formatCount(data.organicKeywords)}
          hint={data.keywordTotal !== null ? `${formatCount(data.keywordTotal)} mots-clés classés au total` : undefined}
          help="Nombre de mots-clés pour lesquels le domaine apparaît dans les résultats naturels de Google."
        />
        <KpiCard label="Valeur du trafic" value={fmtUsd(data.trafficValueUsd)} hint="Par mois" help="Ce que coûterait ce trafic en publicité Google Ads : une façon de mesurer sa valeur commerciale." />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Bars title="Répartition des positions" rows={buckets} help="Nombre de mots-clés du domaine par tranche de position dans Google." />
        <Bars
          title="Mots-clés par intention"
          rows={intents}
          note={`Calculé sur les ${formatCount(data.analyzedKeywords)} mots-clés les plus forts en trafic.`}
          help="Ce que cherche l'internaute : s'informer, comparer, acheter, ou retrouver un site précis."
        />
      </div>

      <section className="space-y-3">
        <SectionHeader as="h2" title="Pages les plus fortes" description="Classées par trafic estimé." />
        <DataTable
          stickyFirstColumn
          columns={PAGE_COLUMNS}
          rows={data.topPages}
          getRowId={(r) => r.url}
          defaultSort={{ key: "traffic", direction: "desc" }}
          pageSize={10}
          caption={`Pages les plus fortes de ${data.domain}`}
          emptyLabel="Aucune page à afficher."
        />
      </section>

      <section className="space-y-3">
        <SectionHeader as="h2" title="Meilleurs mots-clés" description="Classés par trafic estimé." />
        <DataTable
          stickyFirstColumn
          columns={KEYWORD_COLUMNS}
          rows={data.topKeywords}
          getRowId={(r) => r.keyword}
          defaultSort={{ key: "traffic", direction: "desc" }}
          pageSize={10}
          searchable={{ placeholder: "Rechercher un mot-clé…", keys: ["keyword"] }}
          exportFileName={`mots-cles-${data.domain}`}
          caption={`Meilleurs mots-clés de ${data.domain}`}
          emptyLabel="Aucun mot-clé à afficher."
        />
      </section>
    </div>
  );
}

export function DomainViewPanel({ siteId, site, competitors, initialDomain }: { siteId: string; site: CompetitorsSiteInfo; competitors: CompetitorRef[]; initialDomain?: string }) {
  const selectId = useId();
  const inputId = useId();
  const errorId = useId();

  const start = useMemo(() => {
    const normalized = initialDomain ? parseDomainInput(initialDomain) : null;
    if (!normalized) return { choice: site.domain, custom: "", applied: null as string | null };
    if (normalized === site.domain || competitors.some((c) => c.domain === normalized)) return { choice: normalized, custom: "", applied: null as string | null };
    return { choice: OTHER, custom: normalized, applied: normalized as string | null };
    // Présélection calculée une seule fois : le choix ultérieur appartient à l'utilisateur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [choice, setChoice] = useState(start.choice);
  const [custom, setCustom] = useState(start.custom);
  const [applied, setApplied] = useState<string | null>(start.applied);
  const [inputError, setInputError] = useState<string | null>(null);

  const domain = choice === OTHER ? applied : choice;
  const base = `/api/seo/${encodeURIComponent(siteId)}/concurrents/domaine`;
  const getUrl = domain ? `${base}?domaine=${encodeURIComponent(domain)}` : null;
  const { envelope, loading, launching, error, launch } = useLabs<DomainViewData>(getUrl, base);

  function onSelect(value: string) {
    setChoice(value);
    setInputError(null);
    if (value !== OTHER) setApplied(null);
  }

  function onSubmitCustom(event: FormEvent) {
    event.preventDefault();
    const parsed = parseDomainInput(custom);
    if (!parsed) {
      setInputError("Ce domaine n'est pas valide (exemple : concurrent.com).");
      return;
    }
    setInputError(null);
    setCustom(parsed);
    setApplied(parsed);
  }

  async function onLaunch(refresh: boolean) {
    if (!domain) return;
    const result = await launch({ domaine: domain, ...(refresh ? { actualiser: true } : {}) });
    if (result?.chargedUsd != null && result.chargedUsd > 0) toast.success(`Analyse de ${domain} terminée : ${formatUsd(result.chargedUsd)} facturés.`);
    else if (result?.status === "ready") toast.success(`Analyse de ${domain} disponible.`);
  }

  const data = envelope?.data ?? null;
  const stale = envelope !== null && data !== null && !envelope.fresh;
  const freshness = envelope ? freshnessSentence(envelope) : "";
  const busy = loading || launching;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-end">
        <div className="min-w-0 sm:w-72">
          <label htmlFor={selectId} className="mb-1 block text-xs text-muted-foreground">
            Domaine à analyser
          </label>
          <NativeSelect id={selectId} value={choice} onChange={(e) => onSelect(e.target.value)} disabled={launching}>
            <option value={site.domain}>{site.domain} (votre site)</option>
            {competitors.map((c) => (
              <option key={c.id} value={c.domain}>
                {c.domain}
                {c.name ? ` — ${c.name}` : ""}
              </option>
            ))}
            <option value={OTHER}>Autre domaine…</option>
          </NativeSelect>
        </div>
        {choice === OTHER ? (
          <form onSubmit={onSubmitCustom} noValidate className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-md">
            <label htmlFor={inputId} className="text-xs text-muted-foreground">
              Domaine saisi
            </label>
            <div className="flex gap-2">
              <Input
                id={inputId}
                value={custom}
                onChange={(e) => {
                  setCustom(e.target.value);
                  setInputError(null);
                }}
                placeholder="exemple.com"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                disabled={launching}
                aria-invalid={inputError ? true : undefined}
                aria-describedby={inputError ? errorId : undefined}
                className="min-w-0 flex-1"
              />
              <Button type="submit" variant="outline" disabled={launching || !custom.trim()}>
                <Search aria-hidden /> Afficher
              </Button>
            </div>
            {inputError ? (
              <p id={errorId} role="alert" className="text-xs text-destructive">
                {inputError}
              </p>
            ) : null}
          </form>
        ) : null}
      </div>

      <div aria-live="polite" aria-busy={busy} className="space-y-4">
        {!domain ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Saisissez un domaine pour consulter son analyse.</p>
        ) : loading ? (
          <div className="space-y-3" role="status" aria-label="Chargement de l'analyse">
            <Skeleton className="h-16 w-full rounded-xl" />
            <div className="grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
          </div>
        ) : (
          <>
            <LabsStatusNotice envelope={envelope} error={error} />

            {envelope && !data && envelope.status === "needs_call" ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                Aucune analyse de <strong className="font-medium text-foreground">{domain}</strong> pour l&apos;instant. Lancez-la ci-dessous : le coût vous est indiqué avant l&apos;appel.
              </p>
            ) : null}

            {stale ? (
              <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-high/40 bg-high/10 px-4 py-3 text-sm">
                <Badge variant="outline" className="border-high/60 text-high">
                  Plus à jour
                </Badge>
                <span className="text-muted-foreground">{freshness || "Ces données datent de plus de 30 jours."} Relancez l&apos;analyse pour les renouveler.</span>
              </div>
            ) : null}

            <LabsLauncher envelope={envelope} launching={launching} loading={loading} launchLabel="Lancer l'analyse" onLaunch={(refresh) => void onLaunch(refresh)} />

            {data ? (
              <>
                {!stale && freshness ? <p className="text-xs text-muted-foreground">{freshness}</p> : null}
                <Results data={data} />
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

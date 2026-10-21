"use client";

import { ChevronRight, Loader2, Plus, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ago } from "@/lib/format";
import { pagePath } from "@/lib/search";
import { isOwnDomain, type KeywordsDto, type KeywordStatus, type KeywordTargetDto } from "@/lib/serp";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { cn } from "@/lib/utils";
import { historyText, positionCell, positionPoints, positionSortValue, trendSortValue, trendView } from "./logic";
import { PositionChart } from "./position-chart";

export type Decide = (kw: { id: string; query: string }, status: KeywordStatus) => void;

/** Évolution de la place du site entre deux relevés : flèche + texte pour lecteur d'écran. */
export function Trend({ k }: { k: KeywordTargetDto }) {
  const t = trendView(k);
  if (!t) {
    return (
      <span className="text-xs text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="sr-only">pas de comparaison</span>
      </span>
    );
  }
  return (
    <span className={cn("text-xs font-medium tabular-nums whitespace-nowrap", t.tone === "good" ? "text-ok" : t.tone === "bad" ? "text-high" : "text-muted-foreground")}>
      <span aria-hidden>{t.text}</span>
      <span className="sr-only">{t.sr}</span>
    </span>
  );
}

/** Mots-clés suivis : tableau triable, détail d'un mot-clé (courbe de sa place + 1re page Google) et ajout à la main. */
export function TrackedTable({
  siteKey,
  data,
  busy,
  decide,
  readOnly,
  adding,
  onAdd,
}: {
  siteKey: string;
  data: KeywordsDto;
  busy: string | null;
  decide: Decide;
  readOnly: boolean;
  adding: boolean;
  onAdd: (query: string) => Promise<boolean>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const full = data.tracked.length >= data.maxTracked;
  const open = data.tracked.find((k) => k.id === openId) ?? null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    if (await onAdd(query)) setQuery("");
  };

  const columns = useMemo<DataColumn<KeywordTargetDto>[]>(() => {
    const cols: DataColumn<KeywordTargetDto>[] = [
      {
        key: "query",
        header: "Mot-clé",
        accessor: (k) => k.query,
        render: (k) => (
          <button
            type="button"
            aria-expanded={openId === k.id}
            onClick={() => setOpenId(k.id)}
            title={`Voir la 1re page Google de « ${k.query} »`}
            className="flex min-h-8 w-full min-w-32 items-start gap-1.5 rounded text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
          >
            <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", openId === k.id && "rotate-90")} aria-hidden />
            <span className="break-words">{k.query}</span>
          </button>
        ),
      },
      {
        key: "position",
        header: "Ce site",
        title: "Place du site dans Google (1 = en tête)",
        accessor: (k) => positionSortValue(k),
        numeric: true,
        render: (k) => {
          const p = positionCell(k);
          return p.kind === "ranked" ? <span className="font-medium">{p.text}</span> : <span className="text-xs text-muted-foreground">{p.text}</span>;
        },
        csv: (k) => k.latest?.ownPosition ?? null,
      },
      {
        key: "trend",
        header: "Évol.",
        title: "Places gagnées ou perdues depuis le relevé précédent",
        accessor: (k) => trendSortValue(k),
        numeric: true,
        render: (k) => <Trend k={k} />,
        csv: (k) => trendSortValue(k),
      },
      {
        key: "first",
        header: "1er aujourd'hui",
        accessor: (k) => k.latest?.results[0]?.domain ?? null,
        hideOnMobile: true,
        render: (k) => {
          const first = k.latest?.results[0];
          if (!first) return <span className="text-muted-foreground">—</span>;
          return isOwnDomain(first.domain, data.domain) ? (
            <span className="font-medium text-ok">ce site</span>
          ) : (
            <span className="block max-w-48 truncate text-muted-foreground" title={first.url}>
              {first.domain}
            </span>
          );
        },
      },
      {
        key: "checked",
        header: "Dernier relevé",
        accessor: (k) => k.latest?.checkedAt ?? null,
        hideOnMobile: true,
        render: (k) => <span className="text-xs text-muted-foreground">{k.latest ? ago(k.latest.checkedAt) : "jamais"}</span>,
      },
    ];
    if (!readOnly) {
      cols.push({
        key: "actions",
        header: "Actions",
        sortable: false,
        accessor: () => null,
        csv: () => null,
        render: (k) => (
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={busy === k.id}
            onClick={(e) => {
              e.stopPropagation();
              decide(k, "REJECTED");
            }}
            title={`Retirer « ${k.query} » des objectifs`}
            aria-label={`Retirer « ${k.query} » des objectifs`}
          >
            {busy === k.id ? <Loader2 className="animate-spin" /> : <X />}
          </Button>
        ),
      });
    }
    return cols;
  }, [openId, data.domain, readOnly, busy, decide]);

  return (
    <div className="space-y-3">
      {data.tracked.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
          Aucun objectif pour l&apos;instant. Lancez une analyse SEO : Claude proposera les mots-clés les plus utiles pour l&apos;activité (y compris ceux où le site n&apos;apparaît pas encore).
          {readOnly ? "" : " Vous pouvez aussi en ajouter un ci-dessous."}
        </p>
      ) : (
        <DataTable
          columns={columns}
          rows={data.tracked}
          getRowId={(k) => k.id}
          defaultSort={{ key: "position", direction: "asc" }}
          pageSize={25}
          searchable={data.tracked.length > 10 ? { placeholder: "Chercher un mot-clé…", keys: ["query"] } : false}
          exportFileName="positions-mots-cles"
          caption="Mots-clés objectifs : place du site dans Google, évolution et dernier relevé. Activez un mot-clé pour voir sa 1re page Google."
          onRowClick={(k) => setOpenId(k.id)}
        />
      )}

      {open && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3 sm:p-4" aria-live="polite">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 text-sm font-semibold break-words">« {open.query} »</h3>
            <Button size="sm" variant="ghost" onClick={() => setOpenId(null)} aria-label={`Fermer le détail de « ${open.query} »`}>
              <X data-icon="inline-start" /> Fermer
            </Button>
          </div>
          <SerpDetail k={open} domain={data.domain} />
        </div>
      )}

      {!readOnly && (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label htmlFor={`kw-add-${siteKey}`} className="sr-only">
            Ajouter un mot-clé objectif
          </label>
          <Input
            id={`kw-add-${siteKey}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={full ? `${data.maxTracked} objectifs : retirez-en un pour en ajouter` : "Ajouter un mot-clé, ex. logiciel gestion clinique"}
            maxLength={120}
            disabled={full || adding}
            className="min-w-0 flex-1 basis-56 pointer-coarse:h-10"
          />
          <Button type="submit" variant="outline" className="pointer-coarse:h-10" disabled={full || adding || query.trim().length < 2}>
            {adding ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Suivre
          </Button>
        </form>
      )}
    </div>
  );
}

/** La 1re page Google relevée pour un mot-clé (le site surligné) et la courbe de sa place. */
function SerpDetail({ k, domain }: { k: KeywordTargetDto; domain: string }) {
  if (!k.latest) return <p className="text-sm text-muted-foreground">Pas encore relevé : ce sera fait au prochain passage (dans le quart d&apos;heure si le relevé est branché).</p>;
  const points = positionPoints(k.history);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        1re page Google relevée {ago(k.latest.checkedAt)}
        {points.length > 1 && <> · place du site, relevé après relevé : {historyText(points)}</>}
        {k.reason && <> · {k.reason}</>}
      </p>
      {points.length > 1 ? (
        <PositionChart points={points} />
      ) : (
        <p className="text-xs text-muted-foreground">Un seul relevé pour l&apos;instant : la courbe de la place du site se dessinera à partir du relevé de la semaine prochaine.</p>
      )}
      <ol className="space-y-1">
        {k.latest.results.map((r) => {
          const own = isOwnDomain(r.domain, domain);
          return (
            <li key={`${r.position}-${r.url}`} className={cn("flex items-baseline gap-2 rounded-md px-2 py-1 text-xs", own && "bg-ok/10 ring-1 ring-ok/30")}>
              <span className="w-5 shrink-0 text-right font-medium tabular-nums text-muted-foreground">{r.position}</span>
              <span className={cn("shrink-0 font-medium", own ? "text-ok" : "text-foreground")}>{own ? `${r.domain} (ce site)` : r.domain}</span>
              {safeHttpUrl(r.url) ? (
                <a href={safeHttpUrl(r.url) as string} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                  {r.title || pagePath(r.url)}
                </a>
              ) : (
                <span className="min-w-0 truncate text-muted-foreground">{r.title || pagePath(r.url)}</span>
              )}
            </li>
          );
        })}
      </ol>
      {k.latest.results.length === 0 && <p className="text-xs text-muted-foreground">Google n&apos;a rendu aucun résultat naturel pour cette recherche.</p>}
    </div>
  );
}

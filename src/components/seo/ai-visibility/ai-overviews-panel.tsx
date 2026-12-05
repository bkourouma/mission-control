"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatShortDate } from "../ui/format";
import { InfoTip } from "../ui/info-tip";
import { KpiCard } from "../ui/kpi-card";
import { TrendChart } from "../ui/trend-chart";
import { competitorsLabel, devicesLabel, FILTER_LABELS, filterRows, otherDomainsLabel, summarySentence, weeksToSeries, type AiOverviewsResponse, type OverviewFilter } from "./ai-overviews-panel-logic";

async function load(siteId: string): Promise<AiOverviewsResponse> {
  let res: Response;
  try {
    res = await fetch(`/api/seo/${encodeURIComponent(siteId)}/visibilite-ia/ai-overviews`, { cache: "no-store" });
  } catch {
    throw new Error("Connexion impossible. Vérifiez votre réseau puis réessayez.");
  }
  if (!res.ok) {
    let message = "Les aperçus générés par l'IA n'ont pas pu être chargés. Réessayez dans un instant.";
    try {
      const b = (await res.json()) as { error?: unknown };
      if (typeof b.error === "string" && b.error) message = b.error;
    } catch {
      /* réponse non JSON */
    }
    throw new Error(message);
  }
  try {
    return (await res.json()) as AiOverviewsResponse;
  } catch {
    throw new Error("Réponse du serveur illisible.");
  }
}

/**
 * Aperçus générés par l'IA en haut des résultats Google (« AI Overviews »), tirés des relevés de positions déjà enregistrés.
 * Charge ses propres données.
 */
export function AiOverviewsPanel({ siteId }: { siteId: string }) {
  const uid = useId();
  const [data, setData] = useState<AiOverviewsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<OverviewFilter>("all");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    load(siteId).then(
      (r) => {
        if (alive.current) setData(r);
      },
      (e: unknown) => {
        if (alive.current) setError(e instanceof Error ? e.message : "Chargement impossible.");
      },
    );
    return () => {
      alive.current = false;
    };
  }, [siteId, attempt]);

  const rows = useMemo(() => (data ? filterRows(data.keywords, filter) : []), [data, filter]);
  const series = useMemo(() => (data ? weeksToSeries(data.series) : []), [data]);

  const title = (
    <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
      Aperçus générés par l&apos;IA (AI Overviews)
      <InfoTip
        label="aperçus générés par l'IA"
        text="Un « AI Overview » est le résumé rédigé par l'IA de Google, affiché en haut des résultats. Être cité dans ce résumé attire des visiteurs ; ne pas y figurer, alors que d'autres y sont, est une occasion manquée."
      />
    </h2>
  );

  if (error) {
    return (
      <section aria-labelledby={`${uid}-title`} className="rounded-xl border border-border bg-card p-4">
        {title}
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-3"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Réessayer
        </Button>
      </section>
    );
  }

  if (!data) {
    return (
      <section aria-labelledby={`${uid}-title`} aria-busy="true" className="rounded-xl border border-border bg-card p-4">
        {title}
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Chargement des aperçus générés par l&apos;IA…
        </p>
      </section>
    );
  }

  const { summary } = data;
  const note = "Données tirées du suivi de positions, sans coût supplémentaire.";

  if (summary.keywordsRead === 0) {
    return (
      <section aria-labelledby={`${uid}-title`} className="rounded-xl border border-border bg-card p-4">
        {title}
        <p className="mt-2 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          Aucun relevé de positions pour le moment. Les aperçus générés par l&apos;IA apparaîtront ici dès que vos mots-clés suivis auront été relevés : consultez le{" "}
          <Link href={`/seo/${encodeURIComponent(siteId)}/positions`} className="font-medium text-foreground underline underline-offset-2">
            suivi de positions
          </Link>
          .
        </p>
        <p className="mt-2 text-xs text-muted-foreground">{note}</p>
      </section>
    );
  }

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div>
        {title}
        <p className="mt-1 text-sm text-muted-foreground">{summarySentence(summary)}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <KpiCard
          label="Mots-clés avec un aperçu IA"
          value={`${summary.withOverview} / ${summary.keywordsRead}`}
          help="Parmi les mots-clés relevés, ceux dont la page de résultats Google affiche un aperçu généré par l'IA (dernier relevé de chacun, ordinateur ou mobile)."
          hint={summary.latestWeek ? `dernier relevé : semaine du ${formatShortDate(summary.latestWeek)}` : undefined}
        />
        <KpiCard
          label="Site cité dans l'aperçu"
          value={`${summary.siteCited}`}
          help="Nombre de mots-clés pour lesquels votre site est cité dans l'aperçu généré par l'IA."
          hint={summary.withOverview > 0 ? `sur ${summary.withOverview} mot${summary.withOverview > 1 ? "s-clés" : "-clé"} avec aperçu` : undefined}
        />
      </div>

      {data.series.length >= 2 ? (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Évolution par semaine</h3>
          <TrendChart series={series} showPrevious={false} height={200} emptyLabel="Pas encore assez de relevés." />
        </div>
      ) : (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Une seule semaine relevée pour le moment : la courbe d&apos;évolution apparaîtra dès la semaine suivante.</p>
      )}

      {summary.withOverview === 0 ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          Aucun de vos mots-clés ne déclenche d&apos;aperçu généré par l&apos;IA pour l&apos;instant. Cette liste se remplira si Google en affiche un lors d&apos;un prochain relevé.
        </p>
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-filter`}>Afficher</Label>
              <NativeSelect id={`${uid}-filter`} value={filter} onChange={(e) => setFilter(e.target.value as OverviewFilter)}>
                {(Object.keys(FILTER_LABELS) as OverviewFilter[]).map((f) => (
                  <option key={f} value={f}>
                    {FILTER_LABELS[f]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <p role="status" className="pb-2 text-sm text-muted-foreground">
              {rows.length} mot{rows.length > 1 ? "s-clés" : "-clé"}
            </p>
          </div>
          {rows.length === 0 ? (
            <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Aucun mot-clé ne correspond à ce filtre.</p>
          ) : (
            <div tabIndex={0} role="region" aria-label="Mots-clés avec un aperçu généré par l'IA (défilable)" className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
              <table className="w-full min-w-[40rem] border-collapse text-sm">
                <caption className="sr-only">Mots-clés dont la page de résultats affiche un aperçu généré par l&apos;IA</caption>
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Mot-clé</th>
                    <th scope="col" className="px-3 py-2 font-medium">Appareil</th>
                    <th scope="col" className="px-3 py-2 font-medium">Votre site cité</th>
                    <th scope="col" className="px-3 py-2 font-medium">Concurrents cités</th>
                    <th scope="col" className="px-3 py-2 font-medium">Semaine du relevé</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const others = otherDomainsLabel(row);
                    return (
                      <tr key={row.keywordId} className="border-t border-border align-top">
                        <th scope="row" className="px-3 py-2 text-left font-medium">{row.query}</th>
                        <td className="px-3 py-2">{devicesLabel(row.devices)}</td>
                        <td className="px-3 py-2">{row.siteCited ? "Oui" : "Non"}</td>
                        <td className="px-3 py-2">
                          <span className="break-all">{competitorsLabel(row)}</span>
                          {others && <span className="mt-0.5 block break-all text-xs text-muted-foreground">Autres sites : {others}</span>}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{formatShortDate(row.weekStart)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{note}</p>
    </section>
  );
}

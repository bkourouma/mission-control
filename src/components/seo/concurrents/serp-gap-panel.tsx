"use client";

/**
 * Repli GRATUIT de l'écart de mots-clés : calculé sur les pages de résultats déjà relevées pour les mots-clés suivis
 * (dernière semaine). Proposé seulement quand l'écart Labs est impossible, en échec, vide ou presque vide ; lancé par un clic, et
 * annoncé comme tel (source, semaine, appareil, profondeur) : jamais substitué en silence à l'écart Labs.
 */
import { ListChecks, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import type { SerpGapReport } from "@/lib/seo/competitors-types";
import { gapCoverageSentence, serpGapQueryString, serpGapSourceSentence } from "./gap-logic";
import { GapTable } from "./gap-table";
import { labsErrorMessage } from "./labs-logic";

export function SerpGapFallback({
  siteId,
  competitors,
  trackedQueries,
  reason,
}: {
  siteId: string;
  competitors: string[];
  trackedQueries: string[];
  /** Phrase courte disant pourquoi le repli est proposé à côté d'un écart payant presque vide. */
  reason?: string;
}) {
  const [state, setState] = useState<{ key: string; report: SerpGapReport | null; error: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const query = serpGapQueryString(competitors);
  const current = state?.key === query ? state : null;

  async function onCompute() {
    if (loading || competitors.length === 0) return;
    setLoading(true);
    try {
      const report = await api<SerpGapReport>(`/api/seo/${encodeURIComponent(siteId)}/concurrents/ecart/releves?${query}`);
      setState({ key: query, report, error: null });
    } catch (err) {
      setState({ key: query, report: null, error: labsErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  }

  const report = current?.report ?? null;
  const data = report?.data ?? null;

  return (
    <section className="space-y-3 rounded-xl border border-dashed border-border px-4 py-3" aria-label="Écart gratuit sur vos mots-clés suivis" aria-busy={loading || undefined}>
      <div className="flex items-start gap-3 text-sm">
        <ListChecks className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="font-medium">Solution gratuite : l&apos;écart sur vos mots-clés suivis</p>
          {reason ? <p className="text-muted-foreground">{reason}</p> : null}
          <p className="text-muted-foreground">
            Calculé sans appel payant, à partir des pages de résultats Google déjà relevées pour vos mots-clés suivis : il montre où vos concurrents se classent et
            pas vous, mais seulement sur ces mots-clés, pas sur tout le marché.
          </p>
        </div>
      </div>
      <Button type="button" variant="outline" disabled={loading || competitors.length === 0} onClick={() => void onCompute()}>
        {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {loading ? "Calcul en cours…" : "Calculer l'écart sur mes mots-clés suivis (gratuit)"}
      </Button>

      <div aria-live="polite" className="space-y-3">
        {current?.error ? (
          <p role="alert" className="text-sm text-destructive">
            {current.error}
          </p>
        ) : null}
        {report && !data && report.message ? <p className="text-sm text-muted-foreground">{report.message}</p> : null}
        {report && data ? (
          <div className="space-y-3">
            <p className="text-sm">
              <strong className="font-medium">Source : vos relevés de positions, pas DataForSEO Labs.</strong> {serpGapSourceSentence(report)} {gapCoverageSentence(data)}.
            </p>
            <GapTable
              siteId={siteId}
              site={data.site}
              competitors={data.competitors}
              rows={data.rows}
              trackedQueries={trackedQueries}
              exportFileName={`ecart-releves-${data.site}`}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

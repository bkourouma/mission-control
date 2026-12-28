"use client";

import { AlertTriangle, Bot, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { TrendChart } from "@/components/seo/ui/trend-chart";
import { formatCount } from "@/components/seo/ui/format";
import type { AiReferralPeriod, AiReferralsResponse } from "@/lib/seo/ai-referrals/types";
import { changeLabel, isEmptyPeriod, linkMessage, PERIOD_OPTIONS, shareLabel, SOURCE_LABELS, visitsLabel } from "./ai-referrals-panel-logic";
import { plainMessage, statusMessage } from "./masked-message";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/visibilite-ia/visites-ia`;

async function call(siteId: string, days: AiReferralPeriod, method: "GET" | "POST"): Promise<AiReferralsResponse> {
  let res: Response;
  try {
    res = await fetch(`${base(siteId)}?jours=${days}`, { method, cache: "no-store" });
  } catch {
    throw new Error("Connexion impossible. Vérifiez votre réseau puis réessayez.");
  }
  if (!res.ok) {
    let message = "Les visites n'ont pas pu être chargées. Réessayez dans un instant.";
    try {
      const b = (await res.json()) as { error?: unknown };
      if (typeof b.error === "string" && b.error) message = plainMessage(b.error) ?? message;
      else message = statusMessage(res.status, message);
    } catch {
      message = statusMessage(res.status, message); // réponse non JSON
    }
    throw new Error(message);
  }
  try {
    return (await res.json()) as AiReferralsResponse;
  } catch {
    throw new Error("Réponse du serveur illisible.");
  }
}

/** Visites venues des assistants d'IA (référents Umami). Charge et actualise ses propres données. */
export function AiReferralsPanel({ siteId }: { siteId: string }) {
  const uid = useId();
  const [days, setDays] = useState<AiReferralPeriod>(28);
  const [resp, setResp] = useState<AiReferralsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    call(siteId, days, "GET").then(
      (r) => {
        if (!alive.current) return;
        setResp(r);
        setError(null);
      },
      (e: unknown) => {
        if (alive.current) setError(e instanceof Error ? e.message : "Chargement impossible.");
      },
    );
    return () => {
      alive.current = false;
    };
  }, [siteId, days, attempt]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshed(false);
    setError(null);
    try {
      const r = await call(siteId, days, "POST");
      if (!alive.current) return;
      setResp(r);
      setRefreshed(true);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Actualisation impossible.");
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [siteId, days]);

  const title = (
    <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
      <Bot className="size-4" aria-hidden /> Visites venues des assistants IA
      <InfoTip
        label="visites venues des assistants IA"
        text="Visiteurs arrivés sur votre site depuis ChatGPT, Perplexity, Gemini, Copilot, Claude et d'autres assistants, d'après l'origine des visites relevée par Umami. Certains assistants n'indiquent pas d'origine : ces visites sont alors classées en « direct » par Umami. Le chiffre affiché est donc un minimum."
      />
    </h2>
  );

  const errorBox = error && (
    <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{error}</span>
    </p>
  );

  if (!resp) {
    return (
      <section aria-labelledby={`${uid}-title`} aria-busy={!error} className="rounded-xl border border-border bg-card p-4">
        {title}
        {error ? (
          <>
            {errorBox}
            <Button type="button" variant="outline" className="mt-3" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>
              Réessayer
            </Button>
          </>
        ) : (
          <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Chargement des visites…
          </p>
        )}
      </section>
    );
  }

  const { link, data } = resp;
  const notice = linkMessage(link);
  const change = changeLabel(data.changePercent);
  const series: { id: string; label: string; points: { date: string; value: number }[] }[] = data.series.map((s) => ({ id: s.source, label: SOURCE_LABELS[s.source], points: s.points }));
  if (series.length === 0) series.push({ id: "total", label: "Total", points: data.daily });

  return (
    <section aria-labelledby={`${uid}-title`} className="rounded-xl border border-border bg-card p-4">
      {title}
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Les visiteurs que les assistants d&apos;IA envoient vers votre site.</p>

      {notice ? (
        <p role="status" className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">{notice}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-period`}>Période</Label>
              <NativeSelect id={`${uid}-period`} value={days} disabled={refreshing} onChange={(e) => setDays(Number(e.target.value) as AiReferralPeriod)}>
                {PERIOD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </NativeSelect>
            </div>
            <Button type="button" variant="outline" disabled={refreshing} onClick={() => void refresh()}>
              {refreshing ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />} Actualiser maintenant
            </Button>
            {refreshed && <p role="status" className="text-sm text-muted-foreground">Visites actualisées.</p>}
          </div>

          {errorBox}

          {isEmptyPeriod(data) ? (
            <p className="mt-3 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
              {data.hasData
                ? "Aucune visite venue d'un assistant d'IA sur cette période."
                : "Aucune visite relevée pour le moment. Cliquez sur « Actualiser maintenant » pour lire les trente derniers jours dans Umami."}
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <p className="text-sm">
                <span className="text-2xl font-semibold tabular-nums">{formatCount(data.total)}</span>{" "}
                <span className="text-muted-foreground">{data.total > 1 ? "visites" : "visite"} sur {data.days} jours</span>
                {change && <span className="ml-2 text-muted-foreground">{change} par rapport aux {data.days} jours précédents</span>}
              </p>

              <div tabIndex={0} role="region" aria-label="Visites par assistant (défilable)" className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
                <table className="w-full min-w-[22rem] border-collapse text-sm">
                  <caption className="sr-only">Visites venues de chaque assistant d&apos;IA sur la période</caption>
                  <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Assistant</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Visites</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Part</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((row) => (
                      <tr key={row.source} className="border-t border-border">
                        <th scope="row" className="px-3 py-2 text-left font-medium">{SOURCE_LABELS[row.source]}</th>
                        <td className="px-3 py-2 text-right tabular-nums" title={visitsLabel(row.visits)}>{formatCount(row.visits)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{shareLabel(row.sharePercent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <TrendChart series={series} showPrevious={false} height={220} emptyLabel="Aucune visite sur cette période." />
            </div>
          )}

          <p className="mt-3 text-xs text-muted-foreground">
            Certains assistants n&apos;envoient pas d&apos;origine : leurs visites sont alors comptées en « direct » par Umami. Ces chiffres sont donc un minimum.
          </p>
        </>
      )}
    </section>
  );
}

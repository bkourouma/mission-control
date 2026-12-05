"use client";

import { useEffect, useState } from "react";
import type { ActionBilan, EffectsBilan } from "@/lib/seo/operations/effets-bilan";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { cn } from "@/lib/utils";
import {
  CAUTION_TEXT,
  EMPTY_TEXT,
  VERDICT_TONE,
  demoBilan,
  horizonCells,
  medianText,
  summarySentence,
} from "./what-worked-logic";

type Load = { key: string; bilan: EffectsBilan | null; error: string | null };

/** Vue « Ce qui a marché » : charge l'effet mesuré des actions appliquées du site (ou la démonstration). */
export function WhatWorked({ siteId, demo = false, headingLevel = 2 }: { siteId: string; demo?: boolean; headingLevel?: 2 | 3 }) {
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Load | null>(null);
  const key = `${siteId}|${demo}|${retry}`;

  useEffect(() => {
    if (demo || !siteId) return;
    const controller = new AbortController();
    fetch(`/api/seo/${encodeURIComponent(siteId)}/actions/effets`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as (EffectsBilan & { error?: string }) | null;
        if (!res.ok || !body || !Array.isArray(body.actions)) throw new Error(body?.error ?? "Les effets mesurés n'ont pas pu être chargés.");
        setLoaded({ key, bilan: body, error: null });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ key, bilan: null, error: e instanceof Error ? e.message : "Les effets mesurés n'ont pas pu être chargés." });
      });
    return () => controller.abort();
  }, [siteId, demo, key]);

  const Heading = headingLevel === 2 ? "h2" : "h3";
  const current = loaded?.key === key ? loaded : null;
  const bilan = demo ? demoBilan() : (current?.bilan ?? null);
  const error = demo ? null : (current?.error ?? null);
  const loading = !demo && !current;

  return (
    <section aria-labelledby={`ww-title-${siteId}`} className="min-w-0 space-y-4" aria-busy={loading}>
      <div className="space-y-1">
        <Heading id={`ww-title-${siteId}`} className="text-lg font-medium">Ce qui a marché</Heading>
        <p className="text-sm text-muted-foreground">{CAUTION_TEXT}</p>
      </div>
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">Chargement des effets mesurés…</p>
      )}
      {error && (
        <EmptyState
          tone="error"
          title="Impossible d'afficher les effets"
          description={error}
          action={
            <button type="button" onClick={() => setRetry((n) => n + 1)} className="rounded-md border px-3 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
              Réessayer
            </button>
          }
        />
      )}
      {bilan && !bilan.actions.length && <EmptyState title="Aucune mesure d'effet" description={EMPTY_TEXT} />}
      {bilan && bilan.actions.length > 0 && <WhatWorkedView bilan={bilan} headingLevel={headingLevel === 2 ? 3 : 4} />}
    </section>
  );
}

/** Synthèse par type d'action puis liste des actions (présentation seule, testable sans réseau). */
export function WhatWorkedView({ bilan, headingLevel = 3 }: { bilan: EffectsBilan; headingLevel?: 3 | 4 }) {
  // Sous-titres un niveau sous le titre de la section ; le titre de chaque action en prend un de plus.
  const SubHeading = headingLevel === 3 ? "h3" : "h4";
  const ActionHeading = headingLevel === 3 ? "h4" : "h5";
  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-2">
        <SubHeading className="text-base font-medium">Synthèse par type d&apos;action</SubHeading>
        <p className="text-sm text-muted-foreground">{summarySentence(bilan)}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <caption className="sr-only">Synthèse des effets mesurés par type d&apos;action</caption>
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Type d&apos;action</th>
                <th scope="col" className="py-2 pr-3 font-medium">Actions</th>
                <th scope="col" className="py-2 pr-3 font-medium">Effet positif probable</th>
                <th scope="col" className="py-2 pr-3 font-medium">Neutre</th>
                <th scope="col" className="py-2 pr-3 font-medium">Effet négatif probable</th>
                <th scope="col" className="py-2 pr-3 font-medium">Trop tôt</th>
                <th scope="col" className="py-2 font-medium">Variation médiane des clics</th>
              </tr>
            </thead>
            <tbody>
              {bilan.summary.map((s) => (
                <tr key={s.kind} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-3 font-medium">{s.kindLabel}</th>
                  <td className="py-2 pr-3 tabular-nums">{s.actions}</td>
                  <td className="py-2 pr-3 tabular-nums">{s.positive}</td>
                  <td className="py-2 pr-3 tabular-nums">{s.neutral}</td>
                  <td className="py-2 pr-3 tabular-nums">{s.negative}</td>
                  <td className="py-2 pr-3 tabular-nums">{s.tooEarly}</td>
                  <td className="py-2 tabular-nums">{medianText(s.medianClickChange)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="space-y-3">
        <SubHeading className="text-base font-medium">Actions appliquées</SubHeading>
        <ul className="m-0 list-none space-y-3 p-0">
          {bilan.actions.map((a) => (
            <li key={a.recommendationId} className="min-w-0">
              <ActionCard action={a} Heading={ActionHeading} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ActionCard({ action, Heading }: { action: ActionBilan; Heading: "h4" | "h5" }) {
  return (
    <article className="min-w-0 space-y-3 rounded-xl border p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Heading className="break-words text-sm font-medium">{action.title}</Heading>
          <p className="break-words text-xs text-muted-foreground">
            {action.kindLabel}
            {action.pageUrl ? ` · ${action.pageUrl}` : ""}
          </p>
        </div>
        <p className={cn("rounded-md border px-2 py-1 text-xs font-medium", VERDICT_TONE[action.verdict])}>
          <span className="sr-only">Verdict : </span>
          {action.verdictLabel}
        </p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <caption className="sr-only">Mesures avant et après pour « {action.title} »</caption>
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-3 font-medium">Horizon</th>
              <th scope="col" className="py-2 pr-3 font-medium">Mesure</th>
              <th scope="col" className="py-2 pr-3 font-medium">Clics (avant → après)</th>
              <th scope="col" className="py-2 pr-3 font-medium">Impressions (avant → après)</th>
              <th scope="col" className="py-2 pr-3 font-medium">Position (avant → après)</th>
              <th scope="col" className="py-2 pr-3 font-medium">Variation des clics</th>
              <th scope="col" className="py-2 font-medium">Autres pages du site (série témoin)</th>
            </tr>
          </thead>
          <tbody>
            {action.horizons.map((h) => {
              const c = horizonCells(h);
              return (
                <tr key={h.horizonDays} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-3 font-medium">{c.horizon}</th>
                  <td className="py-2 pr-3">{c.status}</td>
                  <td className="py-2 pr-3 tabular-nums">{c.clicks}</td>
                  <td className="py-2 pr-3 tabular-nums">{c.impressions}</td>
                  <td className="py-2 pr-3 tabular-nums">{c.position}</td>
                  <td className="py-2 pr-3 tabular-nums">{c.clickChange}</td>
                  <td className="py-2 tabular-nums">{c.control}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}

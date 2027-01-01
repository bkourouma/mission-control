"use client";

import { useEffect, useState } from "react";
import type { ActionBilan, EffectsBilan } from "@/lib/seo/operations/effets-bilan";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useShowMore } from "./show-more";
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
        setLoaded({ key, bilan: null, error: messageEchec(e, "Les effets mesurés n'ont pas pu être chargés.") });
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
        <div role="status" className="space-y-3">
          <span className="sr-only">Chargement des effets mesurés…</span>
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      )}
      {error && (
        <ErrorState title="Impossible d'afficher les effets" description={error} onRetry={() => setRetry((n) => n + 1)} />
      )}
      {bilan && !bilan.actions.length && <EmptyState bordered title="Aucune mesure d'effet" description={EMPTY_TEXT} />}
      {bilan && bilan.actions.length > 0 && <WhatWorkedView bilan={bilan} headingLevel={headingLevel === 2 ? 3 : 4} />}
    </section>
  );
}

/** Synthèse par type d'action puis liste des actions (présentation seule, testable sans réseau). */
export function WhatWorkedView({ bilan, headingLevel = 3 }: { bilan: EffectsBilan; headingLevel?: 3 | 4 }) {
  // Sous-titres un niveau sous le titre de la section ; le titre de chaque action en prend un de plus.
  const SubHeading = headingLevel === 3 ? "h3" : "h4";
  const ActionHeading = headingLevel === 3 ? "h4" : "h5";
  const actions = useShowMore(bilan.actions, "action", "actions");
  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-2">
        <SubHeading className="text-base font-medium">Synthèse par type d&apos;action</SubHeading>
        <p className="text-sm text-muted-foreground">{summarySentence(bilan)}</p>
        <Table mobileCards stickyFirstColumn scrollLabel="Synthèse par type d'action">
          <TableCaption className="sr-only">Synthèse des effets mesurés par type d&apos;action</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Type d&apos;action</TableHead>
              <TableHead numeric>Actions</TableHead>
              <TableHead numeric>Effet positif probable</TableHead>
              <TableHead numeric>Neutre</TableHead>
              <TableHead numeric>Effet négatif probable</TableHead>
              <TableHead numeric>Trop tôt</TableHead>
              <TableHead numeric>Variation médiane des clics</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bilan.summary.map((s) => (
              <TableRow key={s.kind}>
                <TableHead scope="row" className="whitespace-normal text-foreground">{s.kindLabel}</TableHead>
                <TableCell numeric label="Actions">{s.actions}</TableCell>
                <TableCell numeric label="Effet positif probable">{s.positive}</TableCell>
                <TableCell numeric label="Neutre">{s.neutral}</TableCell>
                <TableCell numeric label="Effet négatif probable">{s.negative}</TableCell>
                <TableCell numeric label="Trop tôt">{s.tooEarly}</TableCell>
                <TableCell numeric label="Variation médiane des clics">{medianText(s.medianClickChange)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="space-y-3">
        <SubHeading className="text-base font-medium">Actions appliquées</SubHeading>
        <ul className="m-0 list-none space-y-3 p-0">
          {actions.visible.map((a) => (
            <li key={a.recommendationId} className="min-w-0">
              <ActionCard action={a} Heading={ActionHeading} />
            </li>
          ))}
        </ul>
        {actions.toggle}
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
      <Table mobileCards stickyFirstColumn scrollLabel={`Mesures avant et après : ${action.title}`}>
        <TableCaption className="sr-only">Mesures avant et après pour « {action.title} »</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Horizon</TableHead>
            <TableHead>Mesure</TableHead>
            <TableHead numeric>Clics (avant → après)</TableHead>
            <TableHead numeric>Impressions (avant → après)</TableHead>
            <TableHead numeric>Position (avant → après)</TableHead>
            <TableHead numeric>Variation des clics</TableHead>
            <TableHead numeric>Autres pages du site (série témoin)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {action.horizons.map((h) => {
            const c = horizonCells(h);
            return (
              <TableRow key={h.horizonDays}>
                <TableHead scope="row" className="text-foreground">{c.horizon}</TableHead>
                <TableCell label="Mesure">
                  <span className="md:inline-block md:min-w-44">{c.status}</span>
                </TableCell>
                <TableCell numeric label="Clics (avant → après)">{c.clicks}</TableCell>
                <TableCell numeric label="Impressions (avant → après)">{c.impressions}</TableCell>
                <TableCell numeric label="Position (avant → après)">{c.position}</TableCell>
                <TableCell numeric label="Variation des clics">{c.clickChange}</TableCell>
                <TableCell numeric label="Autres pages du site (série témoin)">{c.control}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </article>
  );
}

"use client";

import { Check, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pagePath } from "@/lib/search";
import type { KeywordsDto } from "@/lib/serp";
import type { Decide } from "./tracked-table";

/** Mots-clés proposés par Claude : pourquoi, quelle page, et les boutons Suivre / Écarter. */
export function ProposedList({ data, busy, decide, readOnly }: { data: KeywordsDto; busy: string | null; decide: Decide; readOnly: boolean }) {
  const full = data.tracked.length >= data.maxTracked;
  if (data.proposed.length === 0) {
    return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">Aucune proposition en attente. Claude en propose à chaque analyse SEO du site.</p>;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {readOnly
          ? "Ce site est archivé : les propositions ne peuvent plus être suivies ni écartées."
          : `Choisissez ceux qui deviennent des objectifs : ils seront relevés chaque semaine${full ? ` (retirez d'abord un objectif : ${data.maxTracked} au plus)` : ""}.`}
      </p>
      <ul className="space-y-2">
        {data.proposed.map((k) => (
          <li key={k.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-background/60 p-3">
            <div className="min-w-0 flex-1 basis-60 space-y-1">
              <p className="text-sm font-medium break-words">{k.query}</p>
              {k.reason && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-medium text-foreground">Pourquoi Claude le propose : </span>
                  {k.reason}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {k.page ? (
                  <>
                    Page : <span className="font-mono break-all">{pagePath(k.page)}</span>
                  </>
                ) : (
                  "Page à créer"
                )}
              </p>
            </div>
            {!readOnly && (
              <div className="flex shrink-0 gap-2">
                <Button size="sm" className="pointer-coarse:h-10" disabled={full || busy === k.id} onClick={() => decide(k, "TRACKED")}>
                  {busy === k.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />} Suivre
                </Button>
                <Button size="sm" variant="ghost" className="pointer-coarse:h-10" disabled={busy === k.id} onClick={() => decide(k, "REJECTED")}>
                  Écarter
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Mots-clés écartés : Claude ne les repropose plus ; on peut les remettre en proposition. */
export function RejectedList({ data, busy, decide, readOnly }: { data: KeywordsDto; busy: string | null; decide: Decide; readOnly: boolean }) {
  if (data.rejected.length === 0) {
    return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">Aucun mot-clé écarté.</p>;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Claude ne repropose plus ces mots-clés.{readOnly ? "" : " Remettez-en un en proposition si vous changez d'avis."}</p>
      <ul className="flex flex-wrap gap-1.5">
        {data.rejected.map((k) => (
          <li key={k.id} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2.5 text-xs pointer-coarse:min-h-10">
            <span className="break-words">{k.query}</span>
            {!readOnly && (
              <Button size="icon-xs" variant="ghost" disabled={busy === k.id} onClick={() => decide(k, "PROPOSED")} title={`Remettre « ${k.query} » dans les propositions`} aria-label={`Remettre « ${k.query} » dans les propositions`}>
                {busy === k.id ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { formatCount, formatSignedNumber, formatSignedPercent } from "@/components/seo/ui/format";
import type { GscMover, GscMovers } from "@/lib/seo/gsc-queries-types";
import { cn } from "@/lib/utils";
import { pagePath } from "./logic";
import { SegmentedTabs, tabPanelProps, useTabIds, type TabItem } from "./segmented-tabs";

type Dim = "query" | "page";
const ITEMS: Array<TabItem<Dim>> = [
  { value: "query", label: "Requêtes" },
  { value: "page", label: "Pages" },
];

function MoverList({ title, movers, dimension, tone }: { title: string; movers: GscMover[]; dimension: Dim; tone: "good" | "bad" }) {
  const Icon = tone === "good" ? ArrowUpRight : ArrowDownRight;
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4" aria-label={title}>
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
        <Icon className={cn("size-4", tone === "good" ? "text-ok" : "text-urgent")} aria-hidden />
        {title}
      </h3>
      {movers.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{tone === "good" ? "Aucune hausse sur la période." : "Aucune baisse sur la période."}</p>
      ) : (
        <ol className="divide-y divide-border">
          {movers.map((m) => {
            const label = dimension === "page" ? pagePath(m.key) : m.key;
            return (
              <li key={m.key} className="flex items-center gap-2 py-1.5 text-sm">
                <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={m.key}>
                  {label}
                </span>
                <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                  {formatCount(m.previousClicks)} → <span className="text-foreground">{formatCount(m.clicks)}</span>
                </span>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums",
                    tone === "good" ? "bg-ok/10 text-ok" : "bg-urgent/10 text-urgent",
                  )}
                >
                  {formatSignedNumber(m.delta)}
                  <span className="sr-only"> clics</span>
                  {m.change !== null ? <span className="ml-1 hidden font-normal sm:inline">({formatSignedPercent(m.change, 0)})</span> : null}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** « Plus fortes hausses » et « Plus fortes baisses » en clics, pour les requêtes ou les pages. */
export function Movers({ queries, pages }: { queries: GscMovers; pages: GscMovers }) {
  const [dim, setDim] = useState<Dim>("query");
  const base = useTabIds();
  const data = dim === "query" ? queries : pages;
  return (
    <div className="@container min-w-0 space-y-3">
      <SegmentedTabs base={base} label="Hausses et baisses par" items={ITEMS} value={dim} onChange={setDim} className="w-fit" />
      <div {...tabPanelProps(base, dim)} className="grid min-w-0 gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 @min-[57rem]:grid-cols-2">
        <MoverList title="Plus fortes hausses" movers={data.gains} dimension={dim} tone="good" />
        <MoverList title="Plus fortes baisses" movers={data.losses} dimension={dim} tone="bad" />
      </div>
    </div>
  );
}

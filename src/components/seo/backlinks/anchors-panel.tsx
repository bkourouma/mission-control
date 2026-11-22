"use client";

/** Répartition des textes d'ancre, ancres principales, pays et types de lien d'un relevé. */
import { useParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { formatCount } from "@/components/seo/ui/format";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import { ANCHOR_CATEGORIES, ANCHOR_CATEGORY_LABELS, type AnchorCategory, type SnapshotDistributions } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import { ExportButton } from "./export-button";
import { TableFrame, Th } from "./parts";
import { ANCHOR_CATEGORY_HELP, anchorText, barWidth, countryName, formatPercentValue, linkTypeLabel } from "./table-logic";

const CATEGORY_COLORS: Record<AnchorCategory, string> = {
  brand: seoChartColor(0),
  naked: seoChartColor(1),
  generic: seoChartColor(2),
  keyword: seoChartColor(3),
  other: "var(--muted-foreground)",
};

const TOP_VISIBLE = 15;
const SHORT_LIST = 8;

function ShortList({ title, rows }: { title: string; rows: Array<{ label: string; count: number }> }) {
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <section aria-label={title} className="min-w-0 rounded-xl border border-border bg-card p-4">
      <h4 className="mb-3 text-sm font-medium">{title}</h4>
      <ul className="space-y-2">
        {rows.slice(0, SHORT_LIST).map((r) => (
          <li key={r.label} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">{r.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{formatCount(r.count)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${barWidth((r.count / max) * 100)}%`, background: seoChartColor(0) }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AnchorsPanel({ distributions, siteId: siteIdProp }: { distributions: SnapshotDistributions; siteId?: string }) {
  // Le panneau ne reçoit pas le site : l'identifiant vient de l'adresse (/seo/[siteId]/…).
  const params = useParams<{ siteId?: string }>();
  const siteId = siteIdProp ?? (typeof params?.siteId === "string" ? params.siteId : null);
  const [showAll, setShowAll] = useState(false);
  const shares = ANCHOR_CATEGORIES.map((category) => distributions.anchors.find((s) => s.category === category) ?? { category, backlinks: 0, percent: 0 });
  const hasShares = distributions.anchors.length > 0 && shares.some((s) => s.backlinks > 0);
  const top = distributions.topAnchors;
  const visibleTop = showAll ? top : top.slice(0, TOP_VISIBLE);
  const countries = distributions.countries.map((c) => ({ label: countryName(c.code), count: c.count }));
  const linkTypes = distributions.linkTypes.map((t) => ({ label: linkTypeLabel(t.type), count: t.count }));

  return (
    <div className={cn("flex min-w-0 flex-col gap-5", SEO_CHART_VARS)}>
      {siteId && (hasShares || top.length > 0) ? (
        <div className="flex justify-end">
          <ExportButton siteId={siteId} type="ancres" />
        </div>
      ) : null}
      {!hasShares && top.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          Aucune donnée sur les textes d&apos;ancre dans ce relevé.
        </p>
      ) : (
        <>
          <section aria-label="Répartition des textes d'ancre" className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-medium">Répartition des textes d&apos;ancre</h3>
            <ul className="space-y-3">
              {shares.map((s) => (
                <li key={s.category} className="relative">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="size-2.5 shrink-0 rounded-sm" style={{ background: CATEGORY_COLORS[s.category] }} aria-hidden />
                      {ANCHOR_CATEGORY_LABELS[s.category]}
                      <InfoTip label={ANCHOR_CATEGORY_LABELS[s.category]} text={ANCHOR_CATEGORY_HELP[s.category]} />
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      <span className="font-medium text-foreground">{formatPercentValue(s.percent)}</span> · {formatCount(s.backlinks)} lien{s.backlinks > 1 ? "s" : ""}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${ANCHOR_CATEGORY_LABELS[s.category]} : ${formatPercentValue(s.percent)} des liens`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(barWidth(s.percent))}
                    aria-valuetext={`${formatPercentValue(s.percent)}, ${s.backlinks} liens`}
                    className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"
                  >
                    <div className="h-full rounded-full" style={{ width: `${barWidth(s.percent)}%`, background: CATEGORY_COLORS[s.category] }} />
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {top.length > 0 ? (
            <section aria-label="Ancres principales" className="flex flex-col gap-3">
              <h3 className="text-sm font-medium">Ancres principales</h3>
              <TableFrame caption="Ancres les plus utilisées" minWidth="min-w-[30rem]">
                <thead className="bg-card shadow-[0_1px_0_var(--border)]">
                  <tr>
                    <Th title="Texte cliquable du lien">Ancre</Th>
                    <Th title="Catégorie du texte d'ancre (marque, adresse brute, générique, mot-clé…)">Type</Th>
                    <Th numeric title="Nombre de liens qui utilisent cette ancre">Liens</Th>
                    <Th numeric title="Nombre de sites différents qui utilisent cette ancre">Domaines référents</Th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTop.map((a, i) => (
                    <tr key={`${a.anchor}|${i}`} className="border-t border-border">
                      <td className={cn("max-w-[16rem] px-3 py-2 break-words", !a.anchor.trim() && "text-muted-foreground italic")}>{anchorText(a.anchor, 120)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{ANCHOR_CATEGORY_LABELS[a.category] ?? a.category}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCount(a.backlinks)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCount(a.referringDomains)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
              {top.length > TOP_VISIBLE ? (
                <Button type="button" variant="outline" size="sm" className="self-start pointer-coarse:min-h-10" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
                  {showAll ? "Afficher moins" : `Afficher les ${formatCount(top.length)} ancres`}
                </Button>
              ) : null}
            </section>
          ) : null}

          {countries.length > 0 || linkTypes.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              <ShortList title="Pays des domaines référents" rows={countries} />
              <ShortList title="Types de lien" rows={linkTypes} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}


import Link from "next/link";
import { formatShortDate } from "@/components/seo/ui/format";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import type { DiscoveryReport } from "@/lib/seo/competitors-types";
import { straddlesRankBreak } from "@/lib/seo/rank-method";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { DiscoveryTable } from "./discovery-tables";
import { InlineNote } from "./empty-states";
import { DEPTH_NOTE } from "./format";
import { concurrentsHref, type ConcurrentsParams } from "./params";

/** Découverte : domaines les plus présents, nouveaux venus et plus fortes progressions sur les mots-clés suivis. */
export function DiscoveryView({ siteId, state, report }: { siteId: string; state: ConcurrentsParams; report: DiscoveryReport }) {
  const full = report.trackedCount >= report.maxTracked;
  const common = { siteId, trackedCount: report.trackedCount, maxTracked: report.maxTracked };
  const toggleHref = concurrentsHref(siteId, { ...state, vue: "decouverte" }, { generiques: !state.generiques });
  const noReference = report.referenceWeek === null;
  // Semaine entièrement non mesurée : des tableaux vides diraient « aucun domaine », ce qu'on ignore.
  const unmeasured = report.keywordCount === 0 && !!report.excludedCount;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        {report.latestWeek && (
          <p className="text-sm text-muted-foreground">
            {`Semaine du ${formatShortDate(report.latestWeek)} · ${RANK_DEVICE_LABELS[report.device]} · ${report.keywordCount} ${report.keywordCount > 1 ? "mots-clés" : "mot-clé"} analysé${report.keywordCount > 1 ? "s" : ""}${report.excludedCount ? ` · ${excludedLabel(report.excludedCount)}` : ""}`}
            {report.referenceWeek && ` · comparé à la semaine du ${formatShortDate(report.referenceWeek)}`}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {`${report.trackedCount} concurrent${report.trackedCount > 1 ? "s" : ""} suivi${report.trackedCount > 1 ? "s" : ""} sur ${report.maxTracked} au plus.`}
          {full && " Limite atteinte : retirez un concurrent dans les réglages pour en ajouter un autre."}
        </p>
        {noReference && <InlineNote>Aucune semaine de référence n&apos;est disponible : les variations et les nouveaux venus apparaîtront quand des relevés plus anciens existeront.</InlineNote>}
        {report.depth === 20 && <InlineNote>{DEPTH_NOTE}</InlineNote>}
        <RankMethodBreakNotice show={straddlesRankBreak(report.referenceWeek, report.latestWeek)} />
      </div>

      {unmeasured ? (
        <InlineNote>{"Aucune position mesurée cette semaine : les domaines présents ne sont pas connus. Ils reviendront dès qu'un relevé lira les résultats assez loin."}</InlineNote>
      ) : (
        <>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Link
            href={toggleHref}
            className="inline-flex min-h-7 items-center gap-2 rounded-md border border-border px-2.5 py-1 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11"
          >
            <span aria-hidden className="inline-flex size-3.5 items-center justify-center rounded-sm border border-border text-[0.65rem] leading-none">
              {state.generiques ? "✓" : ""}
            </span>
            {state.generiques
              ? "Afficher les grands sites généralistes"
              : `Afficher les grands sites généralistes (${report.hiddenGeneric} masqué${report.hiddenGeneric > 1 ? "s" : ""})`}
          </Link>
          <span className="text-xs text-muted-foreground">Réseaux sociaux, encyclopédies, places de marché : masqués par défaut.</span>
        </div>

        <section aria-labelledby="dec-present" className="space-y-3">
          <h2 id="dec-present" className="text-sm font-semibold">
            Les plus présents
          </h2>
          <DiscoveryTable {...common} rows={report.mostPresent} fileName="decouverte-plus-presents" caption="Domaines les plus présents" showDelta emptyLabel="Aucun autre domaine dans les résultats suivis." />
        </section>

        <section aria-labelledby="dec-new" className="space-y-3">
          <h2 id="dec-new" className="text-sm font-semibold">
            Nouveaux venus
          </h2>
          <p className="text-xs text-muted-foreground">Domaines présents cette semaine et absents à la semaine de référence.</p>
          <DiscoveryTable
            {...common}
            rows={report.newcomers}
            fileName="decouverte-nouveaux-venus"
            caption="Nouveaux venus"
            showDelta={false}
            emptyLabel={noReference ? "Pas de semaine de référence pour repérer les nouveaux venus." : "Aucun nouveau venu sur cette fenêtre."}
          />
        </section>

        <section aria-labelledby="dec-rise" className="space-y-3">
          <h2 id="dec-rise" className="text-sm font-semibold">
            Plus fortes progressions
          </h2>
          <DiscoveryTable
            {...common}
            rows={report.risers}
            fileName="decouverte-progressions"
            caption="Plus fortes progressions"
            sortKey="delta"
            showDelta
            emptyLabel={noReference ? "Pas de semaine de référence pour mesurer les progressions." : "Aucune progression sur cette fenêtre."}
          />
        </section>
        </>
      )}
    </div>
  );
}

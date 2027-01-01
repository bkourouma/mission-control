import { Info } from "lucide-react";
import { PositionValue } from "@/components/seo/rank/cells";
import { Panel } from "@/components/seo/rank/panel";
import { weekLabel } from "@/components/seo/rank/logic";
import { formatCount } from "@/components/seo/ui/format";
import { SectionHeader } from "@/components/seo/ui/section-header";
import type { SerpFeatureRow, SerpFeaturesView } from "@/lib/seo/rank-metrics-types";
import { cn } from "@/lib/utils";
import {
  FEATURE_STATUS_LABELS,
  featureBar,
  featureStatus,
  keywordCountText,
  noFeaturesAtAll,
  orderFeatures,
  OWNER_UNKNOWN_NOTICE,
  pctText,
  showOwnerNotice,
  sortFeatureKeywords,
  type FeatureStatus,
} from "./logic";
import { HolderDomain, HolderList } from "./holders";
import { SerpMatrix } from "./serp-matrix";

const STATUS_TONE: Record<FeatureStatus, string> = {
  absent: "bg-muted text-muted-foreground",
  "to-conquer": "bg-high/15 text-high",
  "partly-owned": "bg-ok/10 text-ok",
  "fully-owned": "bg-ok/15 text-ok",
};
const STATUS_SYMBOL: Record<FeatureStatus, string> = { absent: "–", "to-conquer": "◎", "partly-owned": "◐", "fully-owned": "●" };

/** Écran Éléments SERP : une carte par élément de la page de résultats, puis la matrice par mot-clé. */
export function SerpFeaturesScreen({ view }: { view: SerpFeaturesView }) {
  const features = orderFeatures(view.features);
  const absent = features.filter((f) => featureStatus(f) === "absent");
  const grid = (rows: SerpFeatureRow[]) => (
    <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((f) => (
        <li key={f.feature}>
          <FeatureCard row={f} checked={view.checkedKeywords} competitorDomains={view.competitorDomains} />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-6">
      <section className="min-w-0 space-y-3">
        <SectionHeader
          as="h2"
          title="Éléments de la page de résultats"
          description={`Sur les ${formatCount(view.checkedKeywords)} mots-clés relevés (${weekLabel(view.week)}), quels éléments Google affiche-t-il, et lesquels occupe votre site ? Cliquez sur « Voir les mots-clés » pour le détail.`}
        />
        <p className="max-w-prose text-xs text-muted-foreground">
          Les « éléments » sont les blocs spéciaux que Google ajoute à sa page de résultats (la « SERP ») : extrait en vedette (la réponse affichée tout en haut), cartes, vidéos, questions fréquentes… Occuper un élément donne plus de visibilité.
        </p>
        {showOwnerNotice(view) && (
          <p className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{OWNER_UNKNOWN_NOTICE}</span>
          </p>
        )}
        {noFeaturesAtAll(view) && <p className="text-sm text-muted-foreground">Aucun élément particulier n&apos;apparaît dans les résultats de vos mots-clés pour le moment.</p>}
        {grid(features.filter((f) => featureStatus(f) !== "absent"))}
        {absent.length > 0 && (
          <details>
            <summary className="cursor-pointer py-1 text-sm text-muted-foreground pointer-coarse:py-2.5">Éléments absents de vos résultats ({absent.length})</summary>
            <div className="mt-2">{grid(absent)}</div>
          </details>
        )}
      </section>

      <Panel title="Détail par mot-clé" description="Pour chaque mot-clé, les éléments présents et ceux que votre site occupe.">
        <SerpMatrix matrix={view.matrix} competitorDomains={view.competitorDomains} />
      </Panel>
    </div>
  );
}

function FeatureCard({ row, checked, competitorDomains }: { row: SerpFeatureRow; checked: number; competitorDomains: readonly string[] }) {
  const status = featureStatus(row);
  const bar = featureBar(row, checked);
  const keywords = sortFeatureKeywords(row.keywords);
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-medium">{row.label}</h3>
        <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium", STATUS_TONE[status])}>
          <span aria-hidden>{STATUS_SYMBOL[status]}</span>
          {FEATURE_STATUS_LABELS[status]}
        </span>
      </header>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">
        {pctText(row.presentPct)} <span className="text-xs font-normal text-muted-foreground">de vos mots-clés</span>
      </p>
      <div
        role="img"
        aria-label={`${row.label} : présent sur ${row.present} mots-clés, dont ${row.owned} occupés par votre site, sur ${checked} relevés`}
        className="flex h-2.5 overflow-hidden rounded-full bg-muted"
      >
        <span className="h-full bg-ok" style={{ width: `${bar.ownedWidth}%` }} />
        <span className="h-full bg-muted-foreground/50" style={{ width: `${bar.otherWidth}%` }} />
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <dt className="text-muted-foreground">Présent</dt>
          <dd className="text-base font-semibold tabular-nums">{formatCount(row.present)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Occupé par vous</dt>
          <dd className="text-base font-semibold text-ok tabular-nums">{formatCount(row.owned)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">À conquérir</dt>
          <dd className="text-base font-semibold tabular-nums">{formatCount(row.opportunities)}</dd>
        </div>
      </dl>
      {row.topHolders.length > 0 && (
        <div className="min-w-0 text-xs">
          <p className="text-muted-foreground">Occupé surtout par :</p>
          <ul className="mt-1 space-y-1">
            {row.topHolders.map((h) => (
              <li key={h.domain} className="min-w-0">
                <HolderDomain domain={h.domain} competitor={h.isCompetitor} count={h.keywords} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {keywords.length > 0 && (
        <details className="group">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
              ▸
            </span>
            Voir les mots-clés <span className="font-normal text-muted-foreground">({keywordCountText(keywords.length)})</span>
          </summary>
          <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-muted/30">
            {keywords.map((k) => (
              <li key={k.keywordId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1 basis-32 font-medium break-words">{k.query}</span>
                <span className="text-muted-foreground">
                  Position <PositionValue position={k.position} note={k.positionNote} className="text-foreground" />
                </span>
                <span className={cn("min-w-0", k.owned ? "font-medium text-ok" : "text-muted-foreground")}>
                  <span aria-hidden>{k.owned ? "✓ " : "• "}</span>
                  {k.owned ? (
                    "Occupé par votre site"
                  ) : k.holdersKnown ? (
                    <>
                      Occupé par <HolderList holders={k.holders} known competitorDomains={competitorDomains} />
                    </>
                  ) : (
                    "Présent, occupé par un autre site"
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

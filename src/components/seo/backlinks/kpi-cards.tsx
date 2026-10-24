"use client";

/** Quatre cartes : autorité (0-100), liens entrants, domaines référents, dofollow / nofollow. */
import { KpiCard } from "@/components/seo/ui";
import { authorityDelta, authorityLevel, authorityFromRank, dofollowPercent } from "@/lib/seo/backlinks/authority";
import { AUTHORITY_LABEL, type SnapshotSummary } from "@/lib/seo/backlinks/types";
import { formatCount } from "@/components/seo/ui/format";
import { formatDay, formatShare, totalChange } from "./screen-logic";

const COMPARISON = "vs relevé précédent";

export function authorityOf(s: SnapshotSummary | null): number | null {
  if (!s) return null;
  return s.authority ?? authorityFromRank(s.rank);
}

export function KpiCards({ latest, previous }: { latest: SnapshotSummary; previous: SnapshotSummary | null }) {
  const authority = authorityOf(latest);
  const delta = authorityDelta(authority, authorityOf(previous));
  const level = authorityLevel(authority);
  const share = dofollowPercent(latest.dofollow, latest.nofollow);
  const noShare = share === null ? null : Math.round((100 - share) * 10) / 10;
  const hasPrevious = previous !== null;

  const linksChange = totalChange(latest.totalBacklinks, previous?.totalBacklinks ?? null);
  const domainsChange = totalChange(latest.referringDomains, previous?.referringDomains ?? null);

  return (
    <section aria-label="Indicateurs du dernier relevé" className="space-y-2">
      <p className="text-xs text-muted-foreground">Dernier relevé : {formatDay(latest.date)}</p>
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={AUTHORITY_LABEL}
          value={authority === null ? "—" : `${authority} / 100`}
          help="Rang DataForSEO ramené sur 100. C'est une estimation de la force de votre domaine, pas une mesure officielle de Google."
          hint={`Niveau : ${level.label}`}
          {...(hasPrevious ? { change: delta, deltaMode: "absolute" as const, deltaAbsolute: delta, deltaUnit: " pts", deltaDecimals: 0, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label="Liens entrants"
          value={formatCount(latest.totalBacklinks)}
          help="Nombre total de liens externes pointant vers votre domaine, selon DataForSEO."
          {...(hasPrevious ? { change: linksChange, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label="Domaines référents"
          value={formatCount(latest.referringDomains)}
          help="Nombre de sites différents qui font au moins un lien vers votre domaine."
          {...(hasPrevious ? { change: domainsChange, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label="Dofollow / Nofollow"
          value={share === null ? "—" : `${formatShare(share)} / ${formatShare(noShare)}`}
          help="Un lien dofollow transmet de l'autorité ; un lien nofollow demande aux moteurs de ne pas la transmettre."
          hint={share === null ? undefined : `${formatCount(latest.dofollow)} dofollow, ${formatCount(latest.nofollow)} nofollow`}
        />
      </div>
      {!hasPrevious && <p className="text-xs text-muted-foreground">Premier relevé : les évolutions apparaîtront dès le prochain.</p>}
    </section>
  );
}

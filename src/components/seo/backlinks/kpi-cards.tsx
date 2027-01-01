"use client";

/**
 * Quatre cartes : autorité (0-100), liens entrants, domaines référents, dofollow / nofollow ; avec les répartitions du relevé,
 * deux cartes de plus : score de spam moyen des liens et liens cassés (estimations du fournisseur DataForSEO).
 */
import { KpiCard } from "@/components/seo/ui";
import { authorityDelta, authorityLevel, authorityFromRank, dofollowPercent } from "@/lib/seo/backlinks/authority";
import { BROKEN_LINKS_HELP, SPAM_AVERAGE_HELP, formatSpamScore, spamLevelLabel } from "@/lib/seo/backlinks/toxicity";
import { AUTHORITY_LABEL, type SnapshotDistributions, type SnapshotSummary } from "@/lib/seo/backlinks/types";
import { formatCount } from "@/components/seo/ui/format";
import { formatDay, formatShare, totalChange } from "./screen-logic";

const COMPARISON = "vs relevé précédent";

export function authorityOf(s: SnapshotSummary | null): number | null {
  if (!s) return null;
  return s.authority ?? authorityFromRank(s.rank);
}

export function KpiCards({
  latest,
  previous,
  distributions,
}: {
  latest: SnapshotSummary;
  previous: SnapshotSummary | null;
  /** Répartitions du relevé (`overview.distributions`) : active les cartes « score de spam » et « liens cassés ». */
  distributions?: Pick<SnapshotDistributions, "spamScore" | "brokenBacklinks"> | null;
}) {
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
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label="Sites qui font un lien"
          value={formatCount(latest.referringDomains)}
          help="Appelés « domaines référents » : le nombre de sites différents qui font au moins un lien vers le vôtre."
          {...(hasPrevious ? { change: domainsChange, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label="Liens entrants"
          value={formatCount(latest.totalBacklinks)}
          help="Appelés « backlinks » : tous les liens d'autres sites vers le vôtre, selon DataForSEO."
          {...(hasPrevious ? { change: linksChange, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label={AUTHORITY_LABEL}
          value={authority === null ? "—" : `${authority} / 100`}
          help="Rang DataForSEO ramené sur 100. C'est une estimation de la force de votre domaine, pas une mesure officielle de Google."
          hint={`Niveau : ${level.label}`}
          {...(hasPrevious ? { change: delta, deltaMode: "absolute" as const, deltaAbsolute: delta, deltaUnit: " pts", deltaDecimals: 0, comparisonLabel: COMPARISON } : {})}
        />
        <KpiCard
          label="Liens qui comptent (dofollow)"
          value={formatShare(share)}
          help="Un lien « dofollow » transmet de l'autorité à votre site ; un lien « nofollow » demande aux moteurs de ne pas la transmettre."
          hint={share === null ? undefined : `${formatCount(latest.dofollow)} dofollow, ${formatCount(latest.nofollow)} nofollow (${formatShare(noShare)})`}
        />
      </div>
      {distributions !== undefined && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <KpiCard
            label="Score de spam moyen des liens"
            value={formatSpamScore(distributions?.spamScore ?? null, true)}
            help={SPAM_AVERAGE_HELP}
            hint={distributions?.spamScore != null ? `Niveau : ${spamLevelLabel(distributions.spamScore)} (estimation DataForSEO)` : "Estimation du fournisseur DataForSEO"}
          />
          <KpiCard
            label="Liens cassés"
            value={formatCount(distributions?.brokenBacklinks ?? null)}
            help={BROKEN_LINKS_HELP}
            hint="Estimation du fournisseur DataForSEO"
          />
        </div>
      )}
      {!hasPrevious && <p className="text-xs text-muted-foreground">Premier relevé : les évolutions apparaîtront dès le prochain.</p>}
    </section>
  );
}

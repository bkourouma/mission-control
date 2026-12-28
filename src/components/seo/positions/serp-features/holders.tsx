import { cn } from "@/lib/utils";
import { HOLDER_UNIDENTIFIED_LABEL, HOLDER_UNKNOWN_LABEL, holderCountText, isTrackedCompetitor } from "./logic";

/** Badge discret signalant un concurrent suivi. */
export function CompetitorBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-md bg-high/15 px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none text-high", className)}>concurrent suivi</span>
  );
}

/** Un domaine occupant : coupé proprement sur téléphone (titre = domaine complet), concurrent suivi mis en évidence. */
export function HolderDomain({ domain, competitor, count }: { domain: string; competitor: boolean; count?: number }) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span title={domain} className={cn("min-w-0 break-all md:break-normal md:wrap-break-word", competitor && "font-medium text-foreground")}>
        {domain}
        {count !== undefined && <span className="font-normal text-muted-foreground"> ({holderCountText(count)})</span>}
      </span>
      {competitor && <CompetitorBadge />}
    </span>
  );
}

/** Liste de domaines occupant un élément pour un mot-clé. Sans domaine : relevé récent -> « non identifié », ancien -> mention actuelle. */
export function HolderList({ holders, known, competitorDomains, max }: { holders: readonly string[]; known: boolean; competitorDomains: readonly string[]; max?: number }) {
  if (holders.length === 0) return <span className="text-muted-foreground">{known ? HOLDER_UNIDENTIFIED_LABEL : HOLDER_UNKNOWN_LABEL}</span>;
  const shown = max !== undefined ? holders.slice(0, max) : holders;
  const hidden = holders.length - shown.length;
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5">
      {shown.map((d) => (
        <HolderDomain key={d} domain={d} competitor={isTrackedCompetitor(d, competitorDomains)} />
      ))}
      {hidden > 0 && (
        <span className="text-muted-foreground" title={holders.slice(max).join(", ")}>
          +{hidden}
        </span>
      )}
    </span>
  );
}

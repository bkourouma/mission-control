import Link from "next/link";
import { AlertTriangle, SearchCheck } from "lucide-react";
import { homeExclusionBanner, INDEXATION_ANCHOR, inspectionInvite } from "@/lib/seo/indexation/labels";
import type { SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { cn } from "@/lib/utils";

const LINK =
  "inline-flex min-h-10 items-center rounded-md font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0";

/**
 * Bandeau d'indexation de la vue d'ensemble d'un site.
 *  - Page d'accueil exclue de l'index Google : bandeau critique (avertissement si le constat est périmé), en clair, avec la
 *    raison donnée par Google, la date du dernier passage du robot, les premières vérifications et un lien vers le détail.
 *  - Page d'accueil jamais inspectée : simple invitation discrète à lancer l'inspection.
 *  - Page d'accueil indexée, ou état inconnu après inspection : rien.
 */
export function HomeIndexationBanner({ status }: { status: Pick<SiteIndexationStatus, "siteId" | "home" | "staleAfterDays"> }) {
  const banner = homeExclusionBanner(status);
  if (banner) {
    const critical = banner.tone === "critical";
    const titleId = `${INDEXATION_ANCHOR}-titre`;
    return (
      <section
        id={INDEXATION_ANCHOR}
        role={critical ? "alert" : "status"}
        aria-labelledby={titleId}
        className={cn(
          "scroll-mt-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
          critical ? "border-urgent/50 bg-urgent/5" : "border-amber-500/40 bg-amber-50 dark:bg-amber-950/30",
        )}
      >
        <AlertTriangle className={cn("mt-0.5 size-5 shrink-0", critical ? "text-urgent" : "text-amber-600 dark:text-amber-400")} aria-hidden />
        <div className="min-w-0 space-y-2">
          <h2 id={titleId} className="text-base font-semibold">
            {banner.title}
          </h2>
          <p>{banner.meaning}</p>
          <p className="font-medium">{banner.reason}</p>
          <p className="text-muted-foreground">{banner.dates}</p>
          {banner.canonicalNote ? <p className="break-words">{banner.canonicalNote}</p> : null}
          {banner.staleNote ? <p className="font-medium">{banner.staleNote}</p> : null}
          <div>
            <p className="font-medium">Premières vérifications :</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {banner.checks.map((check) => (
                <li key={check}>{check}</li>
              ))}
            </ol>
          </div>
          <Link href={banner.href} className={LINK}>
            {banner.linkLabel}
          </Link>
        </div>
      </section>
    );
  }
  const invite = inspectionInvite(status);
  if (invite) {
    return (
      <p id={INDEXATION_ANCHOR} className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <SearchCheck className="size-3.5 shrink-0" aria-hidden />
        <span>{invite.text}</span>
        <Link href={invite.href} className={LINK}>
          {invite.linkLabel}
        </Link>
      </p>
    );
  }
  return null;
}

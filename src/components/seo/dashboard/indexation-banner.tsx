import Link from "next/link";
import { AlertTriangle, SearchCheck } from "lucide-react";
import { homeExclusionBanner, INDEXATION_ANCHOR, inspectionInvite } from "@/lib/seo/indexation/labels";
import type { SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { cn } from "@/lib/utils";

const LINK =
  "inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0";

/**
 * Bandeau d'indexation de la vue d'ensemble d'un site.
 *  - Page d'accueil exclue de l'index Google : bandeau critique (avertissement si le constat est périmé), en clair, avec la
 *    raison donnée par Google, la date du dernier passage du robot, les premières vérifications et un lien vers le détail.
 *  - Page d'accueil jamais inspectée : simple invitation discrète à lancer l'inspection.
 *  - Page d'accueil indexée, ou état inconnu après inspection : rien.
 * `part` permet de placer le bandeau en tête de page et l'invitation après les chiffres ; sans lui, les deux cas sont rendus.
 */
export function HomeIndexationBanner({ status, part }: { status: Pick<SiteIndexationStatus, "siteId" | "home" | "staleAfterDays">; part?: "banner" | "invite" }) {
  const banner = homeExclusionBanner(status);
  if (banner) {
    if (part === "invite") return null;
    const critical = banner.tone === "critical";
    const titleId = `${INDEXATION_ANCHOR}-titre`;
    return (
      <section
        id={INDEXATION_ANCHOR}
        role={critical ? "alert" : "status"}
        aria-labelledby={titleId}
        className={cn(
          "scroll-mt-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
          critical ? "border-urgent/50 bg-urgent/10" : "border-warning/40 bg-warning/10",
        )}
      >
        <AlertTriangle className={cn("mt-0.5 size-5 shrink-0", critical ? "text-urgent" : "text-warning")} aria-hidden />
        <div className="min-w-0 space-y-2">
          <h2 id={titleId} className="text-base font-semibold">
            {banner.title}
          </h2>
          <p>{banner.meaning}</p>
          <p className="font-medium">{banner.reason}</p>
          <p className="text-muted-foreground">{banner.dates}</p>
          {banner.canonicalNote ? <p className="break-words">{banner.canonicalNote}</p> : null}
          {banner.staleNote ? <p className="font-medium">{banner.staleNote}</p> : null}
          {/* Repliées pour que les chiffres restent proches ; un clic les déplie. */}
          <details>
            <summary className="min-h-6 cursor-pointer rounded-md font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:py-3">
              Premières vérifications à faire ({banner.checks.length})
            </summary>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {banner.checks.map((check) => (
                <li key={check}>{check}</li>
              ))}
            </ol>
          </details>
          <Link href={banner.href} className={LINK}>
            {banner.linkLabel}
          </Link>
        </div>
      </section>
    );
  }
  const invite = part === "banner" ? null : inspectionInvite(status);
  if (invite) {
    return (
      <div id={INDEXATION_ANCHOR} className="flex items-start gap-2 text-xs text-muted-foreground">
        <SearchCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <p className="min-w-0">
          <span>{invite.text}</span>{" "}
          <Link href={invite.href} className={LINK}>
            {invite.linkLabel}
          </Link>
        </p>
      </div>
    );
  }
  return null;
}

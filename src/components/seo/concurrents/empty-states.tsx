import { CalendarClock, Hourglass, KeyRound, SearchX, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { competitorsSettingsHref, discoveryHref, positionsOverviewHref, RANKINGS_EMPTY_TITLES, trackedSentence, type RankingsEmptyKind } from "./empty-logic";

/** Encadré d'état : icône, titre, texte et action facultative. */
function Notice({ icon, title, children, className, role }: { icon: ReactNode; title: string; children: ReactNode; className?: string; role?: "status" }) {
  return (
    <section role={role} className={cn("flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center", className)}>
      <span className="text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="max-w-md space-y-2 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

const linkClass = "inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11";

/** Aucun relevé à comparer : une raison précise par cas (voir `rankingsEmptyKind`). */
export function NoRankings({ siteId, kind, trackedKeywords, deviceLabel }: { siteId: string; kind: RankingsEmptyKind; trackedKeywords: number; deviceLabel?: string }) {
  const icon = kind === "pending" ? <Hourglass className="size-6" /> : kind === "not-configured" ? <KeyRound className="size-6" /> : <SearchX className="size-6" />;
  return (
    <Notice icon={icon} title={RANKINGS_EMPTY_TITLES[kind]} role="status">
      {kind === "no-keywords" && (
        <>
          <p>Aucun mot-clé n&apos;est suivi pour ce site : sans mots-clés suivis, il n&apos;y a pas de positions à comparer.</p>
          <p>
            Ajoutez vos mots-clés dans l&apos;onglet Positions → Vue d&apos;ensemble, bloc « Gérer les mots-clés » (en bas de page).{" "}
            <Link href={positionsOverviewHref(siteId)} className={linkClass}>
              Ouvrir Positions → Vue d&apos;ensemble
            </Link>
          </p>
        </>
      )}
      {kind === "pending" && (
        <p>
          {trackedSentence(trackedKeywords)}, mais aucun relevé n&apos;est encore enregistré. Le premier relevé est en cours de collecte : comptez en général quelques minutes à quelques dizaines
          de minutes. Rechargez cette page ensuite, la comparaison s&apos;affichera d&apos;elle-même.
        </p>
      )}
      {kind === "not-configured" && (
        <p>
          {trackedSentence(trackedKeywords)}, mais aucun relevé n&apos;est possible : le service qui relève les positions (DataForSEO) n&apos;est pas encore relié au tableau de bord. Demandez à la
          personne qui l&apos;administre de le relier.
        </p>
      )}
      {kind === "archived" && <p>Ce site est archivé : {trackedKeywords > 1 ? `ses ${trackedKeywords} mots-clés ne sont plus relevés` : "son mot-clé n'est plus relevé"} et aucun relevé n&apos;est enregistré. Désarchivez le site pour reprendre la collecte.</p>}
      {kind === "no-data" && (
        <p>
          Aucun relevé n&apos;existe pour {deviceLabel ? `l'appareil « ${deviceLabel} »` : "cet appareil"}. Essayez l&apos;autre appareil dans les réglages de l&apos;écran, ou attendez le prochain
          relevé hebdomadaire.
        </p>
      )}
    </Notice>
  );
}

/** Aucun concurrent suivi (des relevés existent) : invitation, affichée au-dessus des données du site. */
export function NoCompetitors({ siteId }: { siteId: string }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-sm">
      <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="min-w-0 flex-1 text-muted-foreground">
        Aucun concurrent suivi pour l&apos;instant : seules les données de votre site sont affichées. Ajoutez-en dans Paramètres du site → Concurrents, ou repérez ceux qui occupent déjà vos
        résultats dans l&apos;onglet Découverte.
      </p>
      <span className="flex flex-wrap gap-x-3">
        <Link href={competitorsSettingsHref(siteId)} className={linkClass}>
          Ajouter des concurrents
        </Link>
        <Link href={discoveryHref(siteId)} className={linkClass}>
          Ouvrir la Découverte
        </Link>
      </span>
    </div>
  );
}

/** Une seule semaine de relevés : pas de variation ni de tendance. */
export function InsufficientHistory() {
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0">Une seule semaine de relevés pour l&apos;instant : les variations et la tendance apparaîtront dès la semaine prochaine.</p>
    </div>
  );
}

/** Mention discrète (information, avertissement léger). */
export function InlineNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-xs text-muted-foreground text-pretty", className)}>{children}</p>;
}

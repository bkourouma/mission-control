import Link from "next/link";
import { Archive, Clock, Filter, Hourglass, KeyRound, PauseCircle, Search, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import type { RankBanner, RankContext } from "@/lib/seo/rank-metrics-types";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { EMPTY_TITLES, formatUsd, latestCheckSentence, selectedLocationLabel, staleBannerParts, weekLabel } from "./logic";

/** Écran vide : pastille d'icône, titre, explication et action (même style que le `Notice` de Positions). */
function EmptyNotice({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center sm:px-6">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <h2 className="text-sm font-medium">{title}</h2>
      {children ? <div className="flex max-w-md flex-col items-center gap-3 text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

const BANNER_ICON: Record<RankBanner, LucideIcon> = { "cap-reached": PauseCircle, "not-configured": KeyRound, archived: Archive, "stale-data": Clock };

function bannerText(banner: RankBanner, context: RankContext): ReactNode {
  switch (banner) {
    case "cap-reached":
      return (
        <>
          <strong className="font-medium text-foreground">Relevés en pause : plafond mensuel DataForSEO atteint</strong> (
          {formatUsd(context.spend.spentUsd)} sur {formatUsd(context.spend.capUsd)}), reprise le mois prochain. Les positions déjà relevées restent consultables.
        </>
      );
    case "not-configured":
      return (
        <>
          <strong className="font-medium text-foreground">DataForSEO n&apos;est pas configuré.</strong> Pour lancer les relevés, l&apos;administrateur doit renseigner{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">DATAFORSEO_LOGIN</code> et{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">DATAFORSEO_PASSWORD</code> dans l&apos;environnement du serveur, puis le redémarrer.
        </>
      );
    case "archived":
      return (
        <>
          <strong className="font-medium text-foreground">Site archivé : lecture seule.</strong> Les positions restent consultables, mais plus aucun nouveau relevé n&apos;est lancé.
        </>
      );
    case "stale-data": {
      if (!context.freshness) {
        return (
          <>
            <strong className="font-medium text-foreground">Relevés anciens :</strong> les positions affichées peuvent ne plus refléter Google ; les relevés sont hebdomadaires.
          </>
        );
      }
      const { lead, rest } = staleBannerParts(context.freshness, context.asOf);
      return (
        <>
          <strong className="font-medium text-foreground">{lead}</strong> {rest}
        </>
      );
    }
  }
}

/** Bandeaux au-dessus des chiffres : plafond atteint, DataForSEO non configuré, site archivé. Rend null s'il n'y en a pas. */
export function RankBanners({ context }: { context: RankContext }) {
  if (context.banners.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" role="region" aria-label="Informations sur les relevés">
      {context.banners.map((b) => {
        const Icon = BANNER_ICON[b];
        return (
          <p
            key={b}
            className={cn(
              "flex items-start gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-sm text-muted-foreground",
              b === "stale-data" ? "border-high/50 bg-high/5" : "border-border",
            )}
          >
            <Icon className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
            <span className="min-w-0">{bannerText(b, context)}</span>
          </p>
        );
      })}
    </div>
  );
}

/** Écran vide selon `context.empty`. Rend null si `context.empty` est null. */
/** `onOverview` : l'écran est déjà la Vue d'ensemble (où se gèrent les mots-clés) : on n'y renvoie pas vers elle-même. */
export function RankEmptyState({ context, onOverview = false }: { context: RankContext; onOverview?: boolean }) {
  const kind = context.empty;
  if (!kind) return null;
  const title = EMPTY_TITLES[kind];
  const overviewHref = `/seo/${encodeURIComponent(context.site.id)}/positions/vue-ensemble`;

  switch (kind) {
    case "no-keywords":
      return (
        <EmptyNotice icon={Search} title={title}>
          <p>Ajoutez les mots-clés sur lesquels vous voulez voir apparaître votre site : nous relèverons leur position dans Google chaque semaine.</p>
          {onOverview ? (
            <p>Utilisez le panneau « Gérer les mots-clés » ci-dessous.</p>
          ) : (
            <Link href={overviewHref} className={cn(buttonVariants(), "pointer-coarse:h-10")}>
              Ajouter des mots-clés dans la Vue d&apos;ensemble
            </Link>
          )}
        </EmptyNotice>
      );
    case "not-configured":
      return (
        <EmptyNotice icon={KeyRound} title={title}>
          <p>
            Vos mots-clés sont enregistrés, mais aucun relevé n&apos;est possible tant que DataForSEO n&apos;est pas relié. L&apos;administrateur doit renseigner{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">DATAFORSEO_LOGIN</code> et{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">DATAFORSEO_PASSWORD</code> dans l&apos;environnement du serveur.
          </p>
        </EmptyNotice>
      );
    case "cap-reached":
      return (
        <EmptyNotice icon={PauseCircle} title={title}>
          <p>
            Le plafond mensuel DataForSEO est atteint ({formatUsd(context.spend.spentUsd)} sur {formatUsd(context.spend.capUsd)}) et aucun relevé n&apos;existe encore pour votre site. Les relevés
            reprendront le mois prochain.
          </p>
        </EmptyNotice>
      );
    case "first-check-pending":
      return (
        <EmptyNotice icon={Hourglass} title={title}>
          <p>
            {context.trackedKeywords > 1 ? `${context.trackedKeywords} mots-clés sont suivis` : "1 mot-clé est suivi"}, mais aucun relevé n&apos;a encore eu lieu. Les relevés sont hebdomadaires : le
            premier arrivera sous peu et vos positions s&apos;afficheront ici dès qu&apos;il sera terminé.
          </p>
        </EmptyNotice>
      );
    case "no-data-for-settings": {
      const location = selectedLocationLabel(context);
      const lastCheck = latestCheckSentence(context);
      return (
        <EmptyNotice icon={Filter} title={title}>
          <p>
            Il existe des relevés pour votre site{lastCheck ? ` (${lastCheck})` : context.latestWeekAny ? ` (dernier : ${weekLabel(context.latestWeekAny)})` : ""}, mais pas pour la combinaison actuelle : appareil «{" "}
            {RANK_DEVICE_LABELS[context.settings.device]} »{location ? `, lieu « ${location} »` : ""}
            {context.settings.tags.length > 0 ? `, étiquettes « ${context.settings.tags.join(", ")} »` : ""} et la période choisie.
          </p>
          <p>Essayez de changer d&apos;appareil, de lieu, de retirer des étiquettes ou d&apos;allonger la période (12 mois, Tout).</p>
        </EmptyNotice>
      );
    }
  }
}

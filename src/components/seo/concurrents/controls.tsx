import Link from "next/link";
import { COMPARISON_WEEKS_OPTIONS, type CompetitorsContext } from "@/lib/seo/competitors-types";
import { RANK_DEVICE_LABELS, RANK_DEVICES, VARIATION_WINDOWS, type RankDevice } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { concurrentsHref, type ConcurrentsParams } from "./params";

interface Option {
  key: string;
  label: string;
  href?: string;
  active: boolean;
  /** Option sans relevé : affichée mais non cliquable. */
  note?: string;
}

/** Groupe d'options en liens (état dans l'adresse) : cibles tactiles d'au moins 40 px sur écran tactile. */
function LinkGroup({ label, options }: { label: string; options: Option[] }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ul aria-label={label} className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
        {options.map((o) => (
          <li key={o.key} className="min-w-0">
            {o.href && !o.active ? (
              <Link
                href={o.href}
                className="flex items-center rounded-md px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11"
              >
                {o.label}
              </Link>
            ) : (
              <span
                aria-current={o.active ? "true" : undefined}
                aria-disabled={o.note ? true : undefined}
                className={cn(
                  "flex items-center rounded-md px-2.5 py-1 text-xs whitespace-nowrap pointer-coarse:min-h-11",
                  o.active ? "bg-surface-raised font-medium text-foreground shadow-xs dark:bg-accent" : "text-muted-foreground line-through decoration-muted-foreground",
                )}
              >
                {o.label}
                {o.note && <span className="ml-1 text-[0.7rem]">({o.note})</span>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Contrôles communs, uniquement ceux utiles à la vue active : appareil (vues sur relevés), semaines (comparaison),
 * fenêtre (découverte, variations), domaine (variations). `variationsDomain` = domaine effectivement analysé.
 */
export function ConcurrentsControls({
  siteId,
  state,
  context,
  variationsDomain,
}: {
  siteId: string;
  state: ConcurrentsParams;
  context: CompetitorsContext;
  variationsDomain?: string;
}) {
  const view = state.vue;
  const onRankings = view === "comparaison" || view === "decouverte" || view === "variations";
  if (!onRankings) return null;

  const href = (patch: Partial<ConcurrentsParams>) => concurrentsHref(siteId, state, patch);
  const hasData = (d: RankDevice) => context.devicesWithData.includes(d);

  const groups = [
    <LinkGroup
      key="device"
      label="Appareil"
      options={RANK_DEVICES.slice()
        .reverse()
        .map((d) => ({
          key: d,
          label: RANK_DEVICE_LABELS[d],
          href: hasData(d) ? href({ appareil: d }) : undefined,
          active: context.device === d && hasData(d),
          note: hasData(d) ? undefined : "aucun relevé",
        }))}
    />,
  ];

  if (view === "comparaison") {
    groups.push(
      <LinkGroup
        key="weeks"
        label="Période"
        options={COMPARISON_WEEKS_OPTIONS.map((w) => ({ key: String(w), label: `${w} sem.`, href: href({ semaines: w }), active: state.semaines === w }))}
      />,
    );
  }
  if (view === "decouverte" || view === "variations") {
    groups.push(
      <LinkGroup
        key="window"
        label="Fenêtre"
        options={VARIATION_WINDOWS.map((w) => ({ key: String(w), label: `${w} jours`, href: href({ fenetre: w }), active: state.fenetre === w }))}
      />,
    );
  }
  if (view === "variations" && variationsDomain) {
    const domains = [context.site.domain, ...context.competitors.map((c) => c.domain)];
    groups.push(
      <LinkGroup
        key="domain"
        label="Domaine"
        options={domains.map((d) => ({
          key: d,
          label: d === context.site.domain ? `${d} (votre site)` : d,
          href: href({ domaine: d }),
          active: d === variationsDomain,
        }))}
      />,
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-2" role="group" aria-label="Réglages de la vue">
      {groups}
    </div>
  );
}

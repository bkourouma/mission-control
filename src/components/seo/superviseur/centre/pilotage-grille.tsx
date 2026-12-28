"use client";

import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CentreActionId } from "@/lib/seo/superviseur/centre/types";
import { cn } from "@/lib/utils";
import { actionsOrdonnees, estPayante, etatCellule, type EtatIndex, type GroupeRubrique, type SiteLigne } from "./pilotage-logic";
import type { EnLancement } from "./lancement-controleur";
import { StatutCellule } from "./statut-cellule";

export interface PilotageProps {
  sites: SiteLigne[];
  groupes: GroupeRubrique[];
  index: EtatIndex;
  selection: ReadonlySet<string>;
  occupe: boolean;
  enLancement?: EnLancement | null;
  onToggleSite: (siteId: string) => void;
  onToggleTous: () => void;
  onLancer: (actionId: CentreActionId, siteId: string) => void;
  onLancerColonne: (actionId: CentreActionId) => void;
  /** Instant (ms) de la dernière actualisation, pour les dates relatives des cellules. */
  maintenant?: number;
}

/** Fond de survol opaque : la colonne figée ne laisse rien voir par transparence, dans les deux thèmes. */
const SURVOL = "group-hover:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]";

export function PilotageGrille({ sites, groupes, index, selection, occupe, enLancement = null, onToggleSite, onToggleTous, onLancer, onLancerColonne, maintenant }: PilotageProps) {
  const actions = actionsOrdonnees(groupes);
  const nbSelection = sites.filter((s) => selection.has(s.id)).length;
  const tous = sites.length > 0 && nbSelection === sites.length;
  const partiel = nbSelection > 0 && !tous;

  return (
    // Hauteur limitée : l'en-tête reste visible en descendant, la colonne « Site » en allant vers la droite.
    <div role="region" aria-label="Tableau de pilotage" tabIndex={0} className="relative max-h-[70dvh] overflow-auto rounded-xl border bg-card outline-none [scrollbar-width:thin] focus-visible:ring-3 focus-visible:ring-ring/50">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Pilotage SEO : état de chaque action pour chaque site</caption>
        <thead className="sticky top-0 z-20">
          <tr>
            <th scope="col" rowSpan={2} className="sticky left-0 z-20 w-48 min-w-48 border-r border-b bg-card px-3 py-2 text-left align-bottom font-medium">
              <span className="flex items-center gap-2">
                <Checkbox checked={tous} indeterminate={partiel} onCheckedChange={() => onToggleTous()} aria-label="Sélectionner tous les sites affichés" />
                Site
              </span>
            </th>
            {groupes.map((g) => (
              <th key={g.id} scope="colgroup" colSpan={g.actions.length} className="border-b border-l bg-surface-sunken px-2 py-1.5 text-center text-xs font-semibold text-foreground">
                {g.libelle}
              </th>
            ))}
          </tr>
          <tr>
            {actions.map((a) => (
              <th key={a.id} scope="col" className="min-w-28 border-b border-l bg-card px-1.5 py-1.5 text-left align-top font-medium">
                <span className="flex flex-col items-start gap-1">
                  <span className="flex w-full items-start justify-between gap-0.5">
                    <span className="text-xs leading-tight">{a.libelle}</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={<Button variant="ghost" size="icon-sm" aria-label={`Actions de colonne : ${a.libelle}`} loading={enLancement?.actionId === a.id} disabled={occupe || sites.length === 0} />}
                      >
                        <ChevronDown aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto min-w-52">
                        <DropdownMenuItem onClick={() => onLancerColonne(a.id)}>Lancer pour les {sites.length} sites affichés</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                  {estPayante(a) ? <Badge variant="warning">payant</Badge> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sites.map((site) => (
            <tr key={site.id} className="group">
              <th scope="row" className={cn("sticky left-0 z-10 w-48 min-w-48 max-w-48 border-r border-b bg-card px-3 py-2 text-left font-normal", SURVOL)}>
                <span className="flex items-center gap-2">
                  <Checkbox checked={selection.has(site.id)} onCheckedChange={() => onToggleSite(site.id)} aria-label={`Sélectionner ${site.name}`} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium" title={site.name}>
                      {site.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {site.domain}
                      {site.dossier ? ` · ${site.dossier}` : ""}
                    </span>
                  </span>
                </span>
              </th>
              {actions.map((a) => (
                <td key={a.id} className={cn("border-b border-l p-0.5 align-middle", SURVOL)}>
                  <StatutCellule site={site} action={a} etat={etatCellule(index, site.id, a.id)} occupe={occupe} enLancement={enLancement?.actionId === a.id && enLancement.siteIds.has(site.id)} onLancer={onLancer} maintenant={maintenant} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

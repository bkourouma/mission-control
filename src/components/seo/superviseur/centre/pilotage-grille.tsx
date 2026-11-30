"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CentreActionId } from "@/lib/seo/superviseur/centre/types";
import { actionsOrdonnees, estPayante, etatCellule, type EtatIndex, type GroupeRubrique, type SiteLigne } from "./pilotage-logic";
import { StatutCellule } from "./statut-cellule";

export interface PilotageProps {
  sites: SiteLigne[];
  groupes: GroupeRubrique[];
  index: EtatIndex;
  selection: ReadonlySet<string>;
  occupe: boolean;
  onToggleSite: (siteId: string) => void;
  onToggleTous: () => void;
  onLancer: (actionId: CentreActionId, siteId: string) => void;
  onLancerColonne: (actionId: CentreActionId) => void;
  /** Instant (ms) de la dernière actualisation, pour les dates relatives des cellules. */
  maintenant?: number;
}

export function PilotageGrille({ sites, groupes, index, selection, occupe, onToggleSite, onToggleTous, onLancer, onLancerColonne, maintenant }: PilotageProps) {
  const actions = actionsOrdonnees(groupes);
  const nbSelection = sites.filter((s) => selection.has(s.id)).length;
  const tous = sites.length > 0 && nbSelection === sites.length;
  const partiel = nbSelection > 0 && !tous;

  return (
    <div className="relative overflow-x-auto rounded-lg border">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Pilotage SEO : état de chaque action pour chaque site</caption>
        <thead>
          <tr>
            <th scope="col" rowSpan={2} className="sticky left-0 z-20 min-w-56 border-b bg-card px-3 py-2 text-left align-bottom font-medium">
              <span className="flex items-center gap-2">
                <Checkbox checked={tous} indeterminate={partiel} onCheckedChange={() => onToggleTous()} aria-label="Sélectionner tous les sites affichés" />
                Site
              </span>
            </th>
            {groupes.map((g) => (
              <th
                key={g.id}
                scope="colgroup"
                colSpan={g.actions.length}
                className="border-b border-l bg-muted/40 px-3 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                {g.libelle}
              </th>
            ))}
          </tr>
          <tr>
            {actions.map((a) => (
              <th key={a.id} scope="col" className="min-w-36 border-b border-l bg-card px-2 py-2 text-left align-top font-medium">
                <span className="flex items-start justify-between gap-1">
                  <span className="flex flex-col items-start gap-1">
                    <span className="text-xs leading-tight">{a.libelle}</span>
                    {estPayante(a) ? <span className="rounded-full bg-high/10 px-1.5 text-[10px] font-medium text-high">payant</span> : null}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="size-6 shrink-0 pointer-coarse:size-10"
                          aria-label={`Actions de colonne : ${a.libelle}`}
                          disabled={occupe || sites.length === 0}
                        />
                      }
                    >
                      <ChevronDown aria-hidden="true" className="size-3.5" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto min-w-52">
                      <DropdownMenuItem onClick={() => onLancerColonne(a.id)}>Lancer pour les {sites.length} sites affichés</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sites.map((site) => (
            <tr key={site.id} className="group hover:bg-muted/40">
              <th scope="row" className="sticky left-0 z-10 border-b bg-card px-3 py-2 text-left font-normal group-hover:bg-muted">
                <span className="flex items-center gap-2">
                  <Checkbox checked={selection.has(site.id)} onCheckedChange={() => onToggleSite(site.id)} aria-label={`Sélectionner ${site.name}`} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{site.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {site.domain}
                      {site.dossier ? ` · ${site.dossier}` : ""}
                    </span>
                  </span>
                </span>
              </th>
              {actions.map((a) => (
                <td key={a.id} className="border-b border-l p-1 align-middle">
                  <StatutCellule site={site} action={a} etat={etatCellule(index, site.id, a.id)} occupe={occupe} onLancer={onLancer} maintenant={maintenant} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

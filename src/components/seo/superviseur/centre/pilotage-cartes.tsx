"use client";

import { useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { actionsOrdonnees, estPayante, etatCellule, type SiteLigne } from "./pilotage-logic";
import type { PilotageProps } from "./pilotage-grille";
import { StatutCellule } from "./statut-cellule";
import { StatutPastille } from "./statut-pastille";

const ORDINATEUR = "(min-width: 64rem)";

function suivreLargeur(notifier: () => void) {
  const media = window.matchMedia(ORDINATEUR);
  media.addEventListener("change", notifier);
  return () => media.removeEventListener("change", notifier);
}

export function PilotageCartes({ sites, groupes, index, selection, occupe, enLancement = null, onToggleSite, onToggleTous, onLancer, maintenant }: PilotageProps) {
  // Sur ordinateur les cartes sont ouvertes d'emblée : on voit l'état de chaque action, comme dans la grille.
  const ordinateur = useSyncExternalStore(suivreLargeur, () => window.matchMedia(ORDINATEUR).matches, () => false);
  const nbSelection = sites.filter((s) => selection.has(s.id)).length;
  const tous = sites.length > 0 && nbSelection === sites.length;
  const actions = actionsOrdonnees(groupes);
  // Seules les bascules de l'utilisateur sont mémorisées ; par défaut, la carte est ouverte si le site a un échec.
  const [bascules, setBascules] = useState<ReadonlyMap<string, boolean>>(new Map());

  const compter = (site: SiteLigne) => {
    let echecs = 0;
    let enCours = 0;
    for (const a of actions) {
      const s = etatCellule(index, site.id, a.id).statut;
      if (s === "ECHEC") echecs++;
      else if (s === "EN_COURS" || s === "EN_FILE") enCours++;
    }
    return { echecs, enCours };
  };

  return (
    <div className="flex flex-col gap-2">
    <Label className="flex w-fit items-center gap-2 px-3 text-sm pointer-coarse:min-h-11">
      <Checkbox checked={tous} indeterminate={nbSelection > 0 && !tous} onCheckedChange={() => onToggleTous()} />
      Sélectionner tous les sites affichés
    </Label>
    <ul className="flex flex-col gap-2">
      {sites.map((site) => {
        const { echecs, enCours } = compter(site);
        // Une seule rubrique affichée (une ou deux lignes) : la carte est ouverte d'emblée.
        const ouvert = bascules.get(site.id) ?? (ordinateur || echecs > 0 || actions.length <= 2);
        const corpsId = `pilotage-carte-${site.id}`;
        return (
          <li key={site.id} className="min-w-0 rounded-xl border bg-card shadow-xs">
            <div className="flex items-center gap-2 px-3 py-1.5">
              <Checkbox checked={selection.has(site.id)} onCheckedChange={() => onToggleSite(site.id)} aria-label={`Sélectionner ${site.name}`} />
              <button
                type="button"
                aria-expanded={ouvert}
                aria-controls={corpsId}
                onClick={() => setBascules((prev) => new Map(prev).set(site.id, !ouvert))}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{site.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {site.domain}
                    {site.dossier ? ` · ${site.dossier}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  {echecs > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      <StatutPastille statut="ECHEC" compact />
                      <span className="text-xs text-destructive">
                        {echecs} échec{echecs > 1 ? "s" : ""}
                      </span>
                    </span>
                  ) : null}
                  {enCours > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      <StatutPastille statut="EN_COURS" compact />
                      <span className="text-xs text-info">{enCours} en cours</span>
                    </span>
                  ) : null}
                </span>
                <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", ouvert && "rotate-180")} />
              </button>
            </div>
            <div id={corpsId} hidden={!ouvert} className={cn("border-t px-2 py-2", ouvert && "grid grid-cols-1 items-start gap-x-4 gap-y-2 @[56rem]:grid-cols-2 @[72rem]:grid-cols-3")}>
              {ouvert
                ? groupes.map((g) => (
                    <section key={g.id} aria-label={g.libelle} className="min-w-0">
                      <h3 className="px-1 pb-1 text-xs font-semibold text-muted-foreground">{g.libelle}</h3>
                      <ul className="flex flex-col">
                        {g.actions.map((a) => (
                          <li key={a.id} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 px-1 text-sm break-words">
                              {a.libelle}
                              {estPayante(a) ? (
                                <Badge variant="warning" className="ml-1.5 align-middle">
                                  payant
                                </Badge>
                              ) : null}
                            </span>
                            <div className="w-32 shrink-0 sm:w-40">
                              <StatutCellule site={site} action={a} etat={etatCellule(index, site.id, a.id)} occupe={occupe} enLancement={enLancement?.actionId === a.id && enLancement.siteIds.has(site.id)} onLancer={onLancer} maintenant={maintenant} />
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))
                : null}
            </div>
          </li>
        );
      })}
    </ul>
    </div>
  );
}

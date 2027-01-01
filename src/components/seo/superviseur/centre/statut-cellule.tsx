"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { memo, useMemo } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CentreActionDto, CentreActionEtat, CentreActionId } from "@/lib/seo/superviseur/centre/types";
import { dateRelative, detailCellule, estEnTravail, estPayante, libelleLancer, libelleStatut, peutLancer, texteInfoCellule, type SiteLigne } from "./pilotage-logic";
import { StatutPastille } from "./statut-pastille";

/** Lien vers la rubrique d'un site (reconstruit côté client : le DTO n'a pas la fonction `lienRubrique`). */
export const lienRubriqueSite = (siteId: string, suffixe: string): string => `/seo/${encodeURIComponent(siteId)}${suffixe}`;

export interface StatutCelluleProps {
  site: SiteLigne;
  action: CentreActionDto;
  etat: CentreActionEtat;
  occupe: boolean;
  /** Le lancement de cette case est parti et attend sa réponse. */
  enLancement?: boolean;
  onLancer: (actionId: CentreActionId, siteId: string) => void;
  /** Instant (ms) de la dernière actualisation : base des dates relatives et déclencheur de leur mise à jour. 0 = maintenant. */
  maintenant?: number;
}

function StatutCelluleBase({ site, action, etat, occupe, enLancement = false, onLancer, maintenant = 0 }: StatutCelluleProps) {
  const now = useMemo(() => (maintenant > 0 ? new Date(maintenant) : new Date()), [maintenant]);
  const date = dateRelative(etat, now);
  const info = useMemo(() => texteInfoCellule(etat, now), [etat, now]);
  const detail = detailCellule(etat);
  const ariaLabel = `${site.name}, ${action.libelle} : ${libelleStatut(etat.statut)}, ${date}${detail ? `, ${detail}` : ""}${enLancement ? ", lancement en cours" : ""}`;
  const lancable = peutLancer(etat.statut);
  const raison = etat.statut === "INDISPONIBLE" ? (detail ?? "Indisponible") : estEnTravail(etat.statut) ? "Déjà en cours" : null;
  const payante = estPayante(action);

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={ariaLabel}
                  aria-busy={enLancement || undefined}
                  className="flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-1.5 py-1 text-left leading-tight outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:justify-center"
                />
              }
            />
          }
        >
          {enLancement ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-info">
              <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
              Lancement…
            </span>
          ) : (
            <StatutPastille statut={etat.statut} />
          )}
          {/* « Jamais lancée » dit déjà tout : pas de seconde mention « Jamais ». */}
          {etat.statut === "JAMAIS" && !etat.derniereExecution ? null : <span className="text-xs tabular-nums text-muted-foreground">{date}</span>}
        </TooltipTrigger>
        <TooltipContent>{info}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-auto min-w-56">
        <DropdownMenuItem disabled={!lancable || occupe} onClick={() => onLancer(action.id, site.id)} className="flex-col items-start gap-0">
          <span className="font-medium">{libelleLancer(etat.statut, etat.message)}</span>
          {raison ? <span className="text-xs text-muted-foreground">{raison}</span> : null}
          {payante && lancable ? <span className="text-xs text-muted-foreground">(payant : devis demandé)</span> : null}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {etat.lienSuivi ? (
          <DropdownMenuItem nativeButton={false} render={<Link href={etat.lienSuivi} />}>
            Voir le suivi
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem nativeButton={false} render={<Link href={lienRubriqueSite(site.id, action.rubrique.suffixe)} />}>
          Ouvrir la rubrique
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Même contenu d'état (l'objet par défaut d'une cellule « jamais lancée » est recréé à chaque rendu). */
const memeEtat = (a: CentreActionEtat, b: CentreActionEtat): boolean =>
  a === b ||
  (a.statut === b.statut &&
    a.derniereExecution === b.derniereExecution &&
    a.message === b.message &&
    a.raisonIndisponible === b.raisonIndisponible &&
    a.lienSuivi === b.lienSuivi);

export const StatutCellule = memo(
  StatutCelluleBase,
  (a, b) =>
    a.site === b.site &&
    a.action === b.action &&
    a.occupe === b.occupe &&
    a.enLancement === b.enLancement &&
    a.onLancer === b.onLancer &&
    (a.maintenant ?? 0) === (b.maintenant ?? 0) &&
    memeEtat(a.etat, b.etat),
);

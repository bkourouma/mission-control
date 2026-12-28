"use client";

import { useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { isCentreActionId, type CentreActionId } from "@/lib/seo/superviseur/centre/types";
import { estPayante, type GroupeRubrique } from "./pilotage-logic";

interface Props {
  groupes: GroupeRubrique[];
  nbSites: number;
  /** Sites sélectionnés mais cachés par le filtre : ils seront lancés eux aussi. */
  nbMasques?: number;
  occupe: boolean;
  onLancer: (actionId: CentreActionId) => void;
  onEffacer: () => void;
}

/** Barre de lancement en lot : visible dès qu'au moins un site est sélectionné (collée en bas de l'écran). */
export function LancementBarre({ groupes, nbSites, nbMasques = 0, occupe, onLancer, onEffacer }: Props) {
  const [choix, setChoix] = useState("");
  if (nbSites < 1) return null;
  const s = nbSites > 1 ? "s" : "";
  const actionId = isCentreActionId(choix) ? choix : null;
  return (
    <div
      role="region"
      aria-label="Lancement en lot"
      // Sur téléphone, la barre reste au-dessus de la navigation du bas.
      className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-col gap-2 rounded-xl border border-primary/40 bg-popover p-3 shadow-lg sm:flex-row sm:flex-wrap sm:items-center md:bottom-2"
    >
      <p aria-live="polite" className="text-sm font-medium sm:shrink-0">
        {nbSites} site{s} sélectionné{s}
        {nbMasques > 0 ? <span className="block text-xs font-normal text-warning">dont {nbMasques} non affiché{nbMasques > 1 ? "s" : ""} à cause du filtre</span> : null}
      </p>
      <NativeSelect aria-label="Action à lancer" value={choix} disabled={occupe} onChange={(e) => setChoix(e.target.value)} className="sm:max-w-xs">
        <option value="">Choisir une action…</option>
        {groupes.map((g) => (
          <optgroup key={g.id} label={g.libelle}>
            {g.actions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.libelle}
                {estPayante(a) ? " (payant)" : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </NativeSelect>
      <div className="flex flex-wrap gap-2 sm:ml-auto">
        <Button type="button" disabled={!actionId || occupe} onClick={() => actionId && onLancer(actionId)}>
          {occupe ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Play aria-hidden />}
          Lancer sur {nbSites} site{s}
        </Button>
        <Button type="button" variant="outline" disabled={occupe} onClick={onEffacer}>
          Effacer la sélection
        </Button>
      </div>
    </div>
  );
}

"use client";

import { useId, useState } from "react";
import { Check, ChevronDown, Clock, Eye, Loader2, Minus, Pencil, X, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { LIBELLES } from "./chat-libelles";
import type { AppelAffiche } from "./chat-types";
import { libelleGenre, libelleStatutVisuel, lignePourAppel, type StatutVisuelAppel } from "./appel-logic";

const ICONES_STATUT: Record<StatutVisuelAppel, LucideIcon> = {
  en_cours: Loader2,
  reussi: Check,
  echoue: X,
  interrompu: Minus,
  attente: Clock,
};

const COULEURS_STATUT: Record<StatutVisuelAppel, string> = {
  en_cours: "text-info",
  reussi: "text-success",
  echoue: "text-destructive",
  interrompu: "text-muted-foreground",
  attente: "text-muted-foreground",
};

/**
 * Ligne discrète d'un appel d'outil (lecture ou écriture) : icône de genre + libellé de genre en texte, libellé français,
 * état (icône + texte, jamais la couleur seule), résumé court. Repliable : le détail montre le résumé complet et l'erreur.
 * Un appel à confirmer est rendu par `CarteConfirmation`, pas par cette ligne.
 */
export function AppelOutil({ appel, enFlux }: { appel: AppelAffiche; enFlux: boolean }) {
  const [ouvert, setOuvert] = useState(false);
  const detailId = useId();
  const ligne = lignePourAppel(appel, { enFlux });
  const IconeGenre = ligne.icone === "ecriture" ? Pencil : Eye;
  const IconeStatut = ICONES_STATUT[ligne.statutVisuel];
  const libelleStatut = libelleStatutVisuel(ligne.statutVisuel);
  const resumeComplet = appel.resume.trim();
  const erreur = (appel.erreurMessage ?? "").trim();

  return (
    <div data-genre={ligne.icone} className="rounded-md bg-muted/40 text-xs">
      <button
        type="button"
        aria-expanded={ouvert}
        aria-controls={detailId}
        onClick={() => setOuvert((v) => !v)}
        className="flex min-h-9 w-full pointer-coarse:min-h-11 items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <IconeGenre aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium text-muted-foreground">{libelleGenre(appel.genre)}</span>
        <span className="min-w-0 shrink truncate font-medium text-foreground">{appel.libelle}</span>
        <span className={cn("ml-auto inline-flex shrink-0 items-center gap-1 font-medium", COULEURS_STATUT[ligne.statutVisuel])}>
          <IconeStatut
            aria-hidden="true"
            className={cn("size-3.5 shrink-0", ligne.statutVisuel === "en_cours" && "animate-spin motion-reduce:animate-none")}
          />
          <span>{libelleStatut}</span>
        </span>
        <ChevronDown aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", ouvert && "rotate-180")} />
        <span className="sr-only">{ouvert ? LIBELLES.appelMasquer : LIBELLES.appelDetails}</span>
      </button>
      {!ouvert && ligne.texte !== "" && ligne.texte !== libelleStatut ? (
        <p className="truncate px-2.5 pb-1.5 text-muted-foreground">{ligne.texte}</p>
      ) : null}
      <div id={detailId} hidden={!ouvert} className="space-y-1 border-t border-border/70 px-2.5 py-2">
        {resumeComplet !== "" ? <p className="whitespace-pre-wrap text-foreground">{resumeComplet}</p> : null}
        {erreur !== "" ? <p className="whitespace-pre-wrap text-destructive">{erreur}</p> : null}
        {resumeComplet === "" && erreur === "" ? <p className="text-muted-foreground">{libelleStatut}</p> : null}
      </div>
    </div>
  );
}

"use client";

import { ClipboardList, History, ListPlus, MessagesSquare, ScanSearch } from "lucide-react";
import { LIBELLES } from "./chat-libelles";
import { texteExemple } from "./saisie-logic";

export interface EtatVideProps {
  /** Le parent remplit la saisie avec ce texte et rend le focus. */
  onChoisir: (texte: string) => void;
  desactive?: boolean;
}

/** Une icône par exemple, dans l'ordre de `LIBELLES.exemples`. */
const ICONES = [History, ClipboardList, ScanSearch, ListPlus];

export function EtatVide({ onChoisir, desactive }: EtatVideProps) {
  return (
    <div className="@container mx-auto flex w-full max-w-3xl flex-col items-center gap-2 text-center sm:gap-4 sm:py-6">
      <span aria-hidden className="hidden size-12 items-center justify-center rounded-full bg-muted text-muted-foreground sm:flex">
        <MessagesSquare className="size-6" />
      </span>
      <div className="space-y-1 sm:space-y-2">
        <h3 className="type-section-title text-balance">{LIBELLES.accueilTitre}</h3>
        <p className="mx-auto max-w-prose text-sm text-pretty text-muted-foreground max-sm:hidden">{LIBELLES.accueilTexte}</p>
        <p className="text-xs text-pretty text-muted-foreground sm:hidden">{LIBELLES.accueilTexteCourt}</p>
      </div>
      <div className="w-full space-y-1.5 text-left sm:space-y-2">
        <h4 className="text-sm font-medium">{LIBELLES.exemplesTitre}</h4>
        <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-1 sm:gap-2 sm:@[28rem]:grid-cols-2">
          {LIBELLES.exemples.map((exemple, i) => {
            const Icone = ICONES[i % ICONES.length]!;
            return (
              <li key={exemple}>
                <button
                  type="button"
                  disabled={desactive}
                  onClick={() => onChoisir(texteExemple(exemple))}
                  className="flex h-full min-h-11 w-full items-center gap-2.5 rounded-lg border border-border bg-background px-2 py-1.5 text-left text-xs sm:px-3 sm:py-2 sm:text-sm outline-none transition-colors hover:border-border-strong hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
                >
                  <Icone aria-hidden className="size-4 shrink-0 text-muted-foreground max-sm:hidden" />
                  <span className="min-w-0">{exemple.endsWith(" ") ? `${exemple}…` : exemple}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="type-caption text-muted-foreground max-sm:hidden">{LIBELLES.exemplesAide}</p>
      </div>
    </div>
  );
}

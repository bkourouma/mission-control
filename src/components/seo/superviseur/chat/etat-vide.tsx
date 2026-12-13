"use client";

import { MessagesSquare } from "lucide-react";
import { LIBELLES } from "./chat-libelles";
import { texteExemple } from "./saisie-logic";

export interface EtatVideProps {
  /** Le parent remplit la saisie avec ce texte et rend le focus. */
  onChoisir: (texte: string) => void;
  desactive?: boolean;
}

export function EtatVide({ onChoisir, desactive }: EtatVideProps) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-5 px-4 py-8 text-center">
      <MessagesSquare aria-hidden className="size-8 text-muted-foreground" />
      <div className="space-y-2">
        <h2 className="font-heading text-lg font-medium">{LIBELLES.accueilTitre}</h2>
        <p className="mx-auto max-w-prose text-sm text-muted-foreground">{LIBELLES.accueilTexte}</p>
      </div>
      <div className="w-full space-y-2 text-left">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{LIBELLES.exemplesTitre}</h3>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {LIBELLES.exemples.map((exemple) => (
            <li key={exemple}>
              <button
                type="button"
                disabled={desactive}
                onClick={() => onChoisir(texteExemple(exemple))}
                className="min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
              >
                {exemple}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

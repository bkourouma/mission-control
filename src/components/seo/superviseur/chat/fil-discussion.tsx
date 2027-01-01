"use client";

import { useEffect, type ReactNode } from "react";
import { ArrowDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LIBELLES } from "./chat-libelles";
import { texteDuMessage } from "./chat-etat-logic";
import type { ErreurChat, MessageAffiche, PhaseChat } from "./chat-types";
import { afficherBoutonBas } from "./defilement-logic";
import { MessageBulle } from "./message-bulle";
import { useSuiviDefilement } from "./use-suivi-defilement";

export interface FilDiscussionProps {
  messages: MessageAffiche[];
  phase: PhaseChat;
  erreur: ErreurChat | null;
  sites: readonly { id: string; name: string }[];
  maintenant: Date;
  peutRenvoyer: boolean;
  onConfirmer: (appelId: string) => void;
  onRefuser: (appelId: string) => void;
  /** Recharge la discussion ; affiché comme bouton « Actualiser » sur les cartes dont le suivi est interrompu. */
  onActualiser?: () => void;
  onRenvoyer: () => void;
  onEffacerErreur: () => void;
  /** Contenu affiché quand il n'y a aucun message (et pas de chargement). */
  vide: ReactNode;
  chargement?: boolean;
  erreurChargement?: string | null;
}

/** Clé qui change quand le contenu du fil change (nouveau message, texte, appel, statut) : déclenche le suivi du défilement. */
function cleContenu(messages: MessageAffiche[]): string {
  const dernier = messages[messages.length - 1];
  if (!dernier) return "0";
  const appels = dernier.segments.map((s) => (s.type === "appel" ? `${s.appel.id}:${s.appel.statut}:${s.appel.action}` : "t")).join(",");
  return `${messages.length}|${dernier.id}|${dernier.statut}|${texteDuMessage(dernier).length}|${appels}`;
}

function Squelettes() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <div className="flex justify-end">
        <Skeleton className="h-9 w-2/3 sm:w-1/3" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-3/5" />
      </div>
      <div className="flex justify-end">
        <Skeleton className="h-9 w-1/2 sm:w-1/4" />
      </div>
    </div>
  );
}

export function FilDiscussion({
  messages,
  phase,
  erreur,
  sites,
  maintenant,
  peutRenvoyer,
  onConfirmer,
  onRefuser,
  onActualiser,
  onRenvoyer,
  onEffacerErreur,
  vide,
  chargement = false,
  erreurChargement = null,
}: FilDiscussionProps) {
  const { ref, contenuRef, enBas, aDuContenuNouveau, allerEnBas, signalerContenu } = useSuiviDefilement(messages.length > 0);
  const cle = cleContenu(messages);
  useEffect(() => {
    signalerContenu(cle);
  }, [cle, signalerContenu]);

  // Seul le dernier message assistant EN_COURS d'un flux actif est « en flux » ; sinon ses appels restés en cours sont interrompus.
  let idEnFlux: string | null = null;
  if (phase === "flux") {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m && m.role === "ASSISTANT" && m.statut === "EN_COURS") {
        idEnFlux = m.id;
        break;
      }
    }
  }

  // Région vivante : toujours le dernier message assistant (en cours ou terminé), sans changement de structure du DOM.
  let idLive: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === "ASSISTANT") {
      idLive = m.id;
      break;
    }
  }

  let corps: ReactNode;
  if (chargement) {
    corps = (
      <div role="status" aria-label={LIBELLES.chargement}>
        <Squelettes />
        <span className="sr-only">{LIBELLES.chargement}</span>
      </div>
    );
  } else if (erreurChargement) {
    corps = (
      <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {erreurChargement}
      </p>
    );
  } else if (messages.length === 0) {
    corps = vide;
  } else {
    corps = (
      <ul className="space-y-5">
        {messages.map((message) => {
          const enFlux = message.id === idEnFlux;
          const bulle = (
            <MessageBulle
              message={message}
              enFlux={enFlux}
              sites={sites}
              maintenant={maintenant}
              onConfirmer={onConfirmer}
              onRefuser={onRefuser}
              desactive={phase === "flux"}
              onActualiser={onActualiser}
            />
          );
          return (
            <li key={message.id}>
              <div aria-live={message.id === idLive ? "polite" : "off"} aria-atomic="false">
                {bulle}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        {/* aria-live="off" : le rôle « log » annoncerait chaque mot du flux ; seule la région du message en cours est annoncée. */}
        <div ref={ref} role="log" aria-live="off" aria-label={LIBELLES.filAria} tabIndex={0} className="h-full overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-2 sm:py-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-4">
          <div ref={contenuRef} className="mx-auto w-full max-w-3xl">
            {corps}
          </div>
        </div>
        {afficherBoutonBas(enBas, aDuContenuNouveau) && messages.length > 0 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <Button type="button" size="lg" variant="outline" className="pointer-events-auto rounded-full bg-card shadow-md dark:bg-card dark:hover:bg-muted" onClick={allerEnBas}>
              <ArrowDown aria-hidden="true" className="size-4" />
              {LIBELLES.alleraBas}
            </Button>
          </div>
        ) : null}
      </div>
      {erreur ? (
        <div role="alert" className="mx-auto flex max-h-48 w-full max-w-3xl shrink-0 flex-wrap items-start gap-2 overflow-y-auto border-t border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:rounded-md sm:border">
          <p className="min-w-[12rem] flex-1 break-words py-1.5">{erreur.message}</p>
          {peutRenvoyer ? (
            <Button type="button" size="lg" variant="outline" onClick={onRenvoyer}>
              {LIBELLES.renvoyer}
            </Button>
          ) : null}
          <Button type="button" size="icon" variant="ghost" aria-label={LIBELLES.fermer} onClick={onEffacerErreur} className="shrink-0">
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

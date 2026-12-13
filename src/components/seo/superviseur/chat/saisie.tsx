"use client";

import { ArrowUp, Square } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import { compteurSaisie } from "./chat-formats";
import { LIBELLES } from "./chat-libelles";
import { LIBELLES_SAISIE, actionTouche, hauteurSaisie, messageBlocage, peutEnvoyer, type BlocageSaisie } from "./saisie-logic";

/** Hauteurs du champ en pixels : une ligne (~44 px) jusqu'à environ huit lignes (~208 px), puis défilement. */
const HAUTEUR_MIN = 44;
const HAUTEUR_MAX = 208;

export interface SaisieProps {
  valeur: string;
  onChange: (valeur: string) => void;
  onEnvoyer: () => void;
  onArreter: () => void;
  /** Une réponse est en cours : « Envoyer » est remplacé par « Arrêter ». */
  enFlux: boolean;
  blocage: BlocageSaisie;
  /** Permet au parent de rendre le focus (clic sur un exemple). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}

export function Saisie({ valeur, onChange, onEnvoyer, onArreter, enFlux, blocage, inputRef }: SaisieProps) {
  const interne = useRef<HTMLTextAreaElement | null>(null);
  const ref = inputRef ?? interne;
  const id = useId();
  const idAide = `${id}-aide`;
  const idBlocage = `${id}-blocage`;
  const idCompteur = `${id}-compteur`;
  const message = messageBlocage(blocage);
  const max = CHAT_LIMITS.userMessageMaxChars;
  const compteur = compteurSaisie(valeur.length, max);
  const envoyable = peutEnvoyer(valeur, blocage);

  // Hauteur automatique, sans dépendre de `field-sizing`.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${hauteurSaisie(el.scrollHeight, HAUTEUR_MIN, HAUTEUR_MAX)}px`;
  }, [valeur, ref]);

  // Rend le focus au champ quand la réponse se termine (fin normale ou « Arrêter »).
  const etaitEnFlux = useRef(enFlux);
  useEffect(() => {
    if (etaitEnFlux.current && !enFlux) ref.current?.focus();
    etaitEnFlux.current = enFlux;
  }, [enFlux, ref]);

  const envoyer = () => {
    if (!envoyable) return;
    onEnvoyer();
    ref.current?.focus();
  };

  const decrit = [idAide, message ? idBlocage : null, compteur.afficher ? idCompteur : null].filter(Boolean).join(" ");
  const tonCompteur = compteur.ton === "erreur" ? "text-destructive font-medium" : compteur.ton === "attention" ? "text-foreground font-medium" : "text-muted-foreground";

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <label htmlFor={`${id}-champ`} className="sr-only">
        {LIBELLES.saisieLabel}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id={`${id}-champ`}
          ref={ref}
          value={valeur}
          rows={1}
          disabled={blocage !== null}
          placeholder={LIBELLES.saisiePlaceholder}
          aria-describedby={decrit}
          aria-invalid={compteur.depasse ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            const action = actionTouche({
              key: e.key,
              shiftKey: e.shiftKey,
              isComposing: e.nativeEvent.isComposing,
              valeur,
              blocage,
            });
            if (action === "envoyer") {
              e.preventDefault();
              envoyer();
            }
          }}
          style={{ minHeight: HAUTEUR_MIN, maxHeight: HAUTEUR_MAX }}
          className={cn(
            "block min-w-0 flex-1 resize-none overflow-y-auto rounded-lg border border-input bg-transparent px-3 py-2.5 text-base leading-6 outline-none transition-colors motion-reduce:transition-none md:text-sm",
            "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30",
          )}
        />
        {enFlux ? (
          <Button type="button" variant="destructive" size="lg" className="h-11 min-w-24 shrink-0 px-3" aria-label="Arrêter la réponse du superviseur" onClick={onArreter}>
            <Square aria-hidden className="fill-current" />
            {LIBELLES.arreter}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            className="h-11 min-w-24 shrink-0 px-3"
            aria-label={LIBELLES_SAISIE.envoyerAria}
            disabled={!envoyable}
            onClick={envoyer}
          >
            <ArrowUp aria-hidden />
            {LIBELLES.envoyer}
          </Button>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs">
        <div className="min-w-0 flex-1 space-y-1">
          <p id={idAide} className="text-muted-foreground">
            {LIBELLES.saisieAide}
          </p>
          {message && (
            <p id={idBlocage} role="status" className="font-medium text-foreground">
              {message}
            </p>
          )}
        </div>
        {compteur.afficher && (
          <p id={idCompteur} aria-live="polite" className={cn("shrink-0 tabular-nums", tonCompteur)}>
            {compteur.depasse ? LIBELLES_SAISIE.compteurDepasse(-compteur.restant) : LIBELLES_SAISIE.compteurRestant(compteur.restant)}
          </p>
        )}
      </div>
    </div>
  );
}

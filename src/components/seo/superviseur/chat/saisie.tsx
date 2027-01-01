"use client";

import { ArrowUp, Paperclip, Square, TriangleAlert } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import { compteurSaisie } from "./chat-formats";
import { LIBELLES } from "./chat-libelles";
import { PastillePiece } from "./pastilles-pieces";
import { ACCEPT_ATTRIBUT, fichiersDepuisTransfert, LIBELLES_PIECES } from "./pieces-jointes-logic";
import type { PieceEnPreparation } from "./use-pieces-jointes";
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
  /** Fichiers en préparation (pastilles) et leurs actions ; absents : pas de bouton « joindre ». */
  pieces?: readonly PieceEnPreparation[];
  onAjouterPieces?: (fichiers: File[]) => void;
  onRetirerPiece?: (cle: string) => void;
  /** Faux : bouton « joindre » désactivé (pas de conversation ouverte). */
  joindrePossible?: boolean;
  /** Un dépôt est en cours : l'envoi attend. */
  depotEnCours?: boolean;
}

export function Saisie({ valeur, onChange, onEnvoyer, onArreter, enFlux, blocage, inputRef, pieces = [], onAjouterPieces, onRetirerPiece, joindrePossible = false, depotEnCours = false }: SaisieProps) {
  const [survol, setSurvol] = useState(false);
  const fichierRef = useRef<HTMLInputElement | null>(null);
  const peutJoindre = Boolean(onAjouterPieces) && joindrePossible && blocage === null;
  const interne = useRef<HTMLTextAreaElement | null>(null);
  const ref = inputRef ?? interne;
  const id = useId();
  const idAide = `${id}-aide`;
  const idBlocage = `${id}-blocage`;
  const idCompteur = `${id}-compteur`;
  const message = messageBlocage(blocage);
  const max = CHAT_LIMITS.userMessageMaxChars;
  const compteur = compteurSaisie(valeur.length, max);
  const envoyable = peutEnvoyer(valeur, blocage) && !depotEnCours;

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
    <div
      className={cn("mx-auto w-full max-w-3xl shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]", survol && "rounded-lg outline-2 outline-dashed outline-ring")}
      onDragOver={(e) => {
        if (!peutJoindre || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setSurvol(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSurvol(false);
      }}
      onDrop={(e) => {
        if (!peutJoindre) return;
        e.preventDefault();
        setSurvol(false);
        onAjouterPieces?.(fichiersDepuisTransfert(e.dataTransfer));
      }}
    >
      {survol ? (
        <p role="status" className="mb-1.5 text-center text-xs font-medium">
          {LIBELLES_PIECES.deposer}
        </p>
      ) : null}
      {pieces.length > 0 ? (
        <ul aria-label={LIBELLES_PIECES.liste} className="mb-2 flex flex-wrap gap-1.5">
          {pieces.map((p) => (
            <PastillePiece key={p.cle} nom={p.nom} taille={p.taille} piece={p.piece} onRetirer={onRetirerPiece ? () => onRetirerPiece(p.cle) : undefined} />
          ))}
        </ul>
      ) : null}
      <label htmlFor={`${id}-champ`} className="sr-only">
        {LIBELLES.saisieLabel}
      </label>
      {/* Téléphone : le champ prend toute la largeur, les boutons passent dessous. */}
      <div className="flex flex-wrap items-end gap-2 sm:flex-nowrap">
        {onAjouterPieces ? (
          <>
            <input
              ref={fichierRef}
              type="file"
              multiple
              hidden
              accept={ACCEPT_ATTRIBUT}
              onChange={(e) => {
                onAjouterPieces(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-11 w-11 shrink-0 px-0"
              aria-label={LIBELLES_PIECES.joindre}
              title={peutJoindre ? `${LIBELLES_PIECES.joindre} (${LIBELLES_PIECES.joindreAide})` : LIBELLES_PIECES.joindreSansConversation}
              disabled={!peutJoindre}
              onClick={() => fichierRef.current?.click()}
            >
              <Paperclip aria-hidden />
            </Button>
          </>
        ) : null}
        <Textarea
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
          className="order-first block min-w-0 basis-full resize-none sm:order-none sm:flex-1 overflow-y-auto px-3 py-2.5 leading-6"
        />
        {enFlux ? (
          <Button type="button" variant="destructive" size="lg" className="ml-auto h-11 shrink-0 px-3 sm:ml-0 sm:min-w-24" aria-label="Arrêter la réponse du superviseur" onClick={onArreter}>
            <Square aria-hidden className="fill-current" />
            {LIBELLES.arreter}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            className="ml-auto h-11 min-w-24 shrink-0 px-3 sm:ml-0"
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
          <p id={idAide} className="text-muted-foreground pointer-coarse:sr-only">
            {LIBELLES.saisieAide}
          </p>
          {message && (
            <p id={idBlocage} role="status" className={cn("flex items-start gap-1.5 font-medium", blocage === "non_configure" ? "text-destructive" : "text-foreground")}>
              {blocage === "non_configure" ? <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /> : null}
              <span>{message}</span>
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

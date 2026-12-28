"use client";

import { Bot, User } from "lucide-react";
import { Fragment } from "react";
import { cn } from "cn";
import { AppelOutil } from "./appel-outil";
import { CarteConfirmation } from "./carte-confirmation";
import { sansJargon } from "./chat-erreurs";
import { dateComplete, formatCoutChat, heureCourte, libelleSite } from "./chat-formats";
import { LIBELLES, NBSP } from "./chat-libelles";
import type { MessageAffiche } from "./chat-types";
import { MarkdownView } from "./markdown-view";
import { CarteDocument } from "./carte-document";
import { PastillesMessage } from "./pastilles-pieces";
import { cheminDocumentDepuisAppel } from "./pieces-jointes-logic";

export interface MessageBulleProps {
  message: MessageAffiche;
  /** Vrai pour le message assistant en cours de flux. */
  enFlux: boolean;
  sites: readonly { id: string; name: string }[];
  maintenant: Date;
  onConfirmer: (appelId: string) => void;
  onRefuser: (appelId: string) => void;
  /** Désactive Confirmer / Refuser des cartes (une réponse est en cours). */
  desactive?: boolean;
  /** Recharge la discussion (carte dont le suivi est interrompu). */
  onActualiser?: () => void;
}

/** Trois points d'attente ; l'animation est coupée si l'utilisateur réduit les animations. */
function IndicateurActivite({ texte }: { texte: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span aria-hidden="true" className="inline-flex gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 animate-pulse rounded-full bg-muted-foreground/60 motion-reduce:animate-none"
            style={{ animationDelay: `${i * 160}ms` }}
          />
        ))}
      </span>
      <span>{texte}</span>
    </div>
  );
}

function EnTete({ libelle, message, aDroite }: { libelle: string; message: MessageAffiche; aDroite: boolean }) {
  const heure = heureCourte(message.creeLe);
  return (
    <div className={cn("mb-1 flex items-baseline gap-2 text-xs text-muted-foreground", aDroite && "justify-end")}>
      <span className="inline-flex items-center gap-1 font-semibold text-foreground">
        {aDroite ? <User aria-hidden="true" className="size-3.5" /> : <Bot aria-hidden="true" className="size-3.5" />}
        {libelle}
      </span>
      {heure !== "" ? (
        <time dateTime={message.creeLe ?? undefined} title={dateComplete(message.creeLe)}>
          {heure}
        </time>
      ) : null}
    </div>
  );
}

export function MessageBulle({ message, enFlux, sites, maintenant, onConfirmer, onRefuser, desactive = false, onActualiser }: MessageBulleProps) {
  if (message.role === "UTILISATEUR") {
    const texte = message.segments.map((s) => (s.type === "texte" ? s.texte : "")).join("");
    return (
      <article data-role="utilisateur" className="flex flex-col items-end">
        <EnTete libelle={LIBELLES.vous} message={message} aDroite />
        <div className="max-w-[85%] whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl sm:max-w-prose rounded-tr-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">
          {texte}
        </div>
        {message.pieces && message.pieces.length > 0 ? (
          <div className="mt-1.5 flex w-full justify-end">
            <PastillesMessage pieces={message.pieces} />
          </div>
        ) : null}
      </article>
    );
  }

  let dernierTexte = -1;
  message.segments.forEach((s, i) => {
    if (s.type === "texte") dernierTexte = i;
  });
  const dernier = message.segments[message.segments.length - 1];
  const sansTexteRecent =
    message.segments.length === 0 || (dernier?.type === "appel" && (dernier.appel.statut === "REUSSI" || dernier.appel.statut === "ECHOUE"));
  const indicateur = enFlux && sansTexteRecent;
  const termine = message.statut !== "EN_COURS" || !enFlux;
  const afficherPied = message.statut !== "EN_COURS";

  return (
    <article data-role="assistant" aria-label={LIBELLES.reponseAria} className="min-w-0">
      <EnTete libelle={LIBELLES.superviseur} message={message} aDroite={false} />
      <div className="min-w-0 space-y-2 text-sm text-foreground">
        {message.segments.map((segment, i) => {
          if (segment.type === "texte") {
            if (segment.texte.trim() === "") return <Fragment key={i} />;
            return <MarkdownView key={i} texte={segment.texte} enFlux={enFlux && i === dernierTexte} />;
          }
          const appel = segment.appel;
          const cheminDocument = cheminDocumentDepuisAppel(appel);
          if (cheminDocument) return <CarteDocument key={appel.id} chemin={cheminDocument} libelle={appel.libelle} resume={appel.resume} />;
          // Une écriture a toujours sa carte (pas de bascule carte -> ligne quand l'appel réussit) ; une lecture a sa ligne.
          if (appel.genre === "ECRITURE" || appel.statut === "A_CONFIRMER") {
            return (
              <CarteConfirmation
                key={appel.id}
                appel={appel}
                siteNom={appel.siteId ? libelleSite(appel.siteId, sites) : undefined}
                maintenant={maintenant}
                onConfirmer={onConfirmer}
                onRefuser={onRefuser}
                enFlux={enFlux}
                desactive={desactive}
                onActualiser={onActualiser}
              />
            );
          }
          return <AppelOutil key={appel.id} appel={appel} enFlux={enFlux} />;
        })}
        {indicateur ? <IndicateurActivite texte={message.segments.length === 0 ? LIBELLES.reflexion : LIBELLES.enCours} /> : null}
      </div>
      {afficherPied && termine ? <PiedMessage message={message} /> : null}
    </article>
  );
}

function PiedMessage({ message }: { message: MessageAffiche }) {
  const interrompu = message.statut === "INTERROMPU";
  const erreur = message.statut === "ERREUR";
  return (
    <div className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
      {interrompu ? <p>{LIBELLES.messageInterrompu}</p> : null}
      {erreur ? (
        <p role="note" className="text-destructive">
          {LIBELLES.messageErreur}
          {message.erreur ? ` ${sansJargon(message.erreur)}` : ""}
        </p>
      ) : null}
      <p>
        <span>
          {LIBELLES.coutMessage}
          {NBSP}: {formatCoutChat(message.coutUsd)}
        </span>
        {message.modele ? (
          <span>
            {" · "}
            {LIBELLES.modeleMessage}
            {NBSP}: {message.modele}
          </span>
        ) : null}
      </p>
    </div>
  );
}

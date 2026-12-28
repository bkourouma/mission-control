"use client";

import { useEffect, useId, useRef } from "react";
import { Check, Clock, Loader2, Minus, RefreshCw, ShieldAlert, ShieldQuestion, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { LIBELLES } from "./chat-libelles";
import type { AppelAffiche } from "./chat-types";
import { coutEstimeTexte, etatCarte, libelleEtatCarte, peutAgir, TEXTES_APPEL, type EtatCarte } from "./appel-logic";
import { messageLisible } from "../messages-lisibles";

const ICONES: Record<EtatCarte, LucideIcon> = {
  attente: ShieldQuestion,
  execution: Loader2,
  refus_en_cours: Loader2,
  interrompue: Minus,
  reussie: Check,
  echouee: X,
  refusee: X,
  expiree: Clock,
};

const COULEURS: Record<EtatCarte, string> = {
  attente: "text-foreground",
  execution: "text-info",
  refus_en_cours: "text-info",
  interrompue: "text-muted-foreground",
  reussie: "text-success",
  echouee: "text-destructive",
  refusee: "text-muted-foreground",
  expiree: "text-muted-foreground",
};

export interface CarteConfirmationProps {
  appel: AppelAffiche;
  /** Nom du site concerné, fourni par le parent ; rien n'est affiché si absent. */
  siteNom?: string | null;
  maintenant: Date;
  onConfirmer: (appelId: string) => void;
  onRefuser: (appelId: string) => void;
  /** Un flux suit cette carte (message en cours de flux). Défaut : vrai. Faux : une exécution affichée devient « interrompue ». */
  enFlux?: boolean;
  /** Désactive Confirmer / Refuser (une réponse est en cours ailleurs dans le fil). */
  desactive?: boolean;
  /** Recharge la discussion ; sans lui, la carte interrompue n'a pas de bouton « Actualiser ». */
  onActualiser?: () => void;
}

/** Carte de demande de confirmation d'une action d'écriture, avec un rendu pour chaque état de `etatCarte`. */
export function CarteConfirmation({ appel, siteNom, maintenant, onConfirmer, onRefuser, enFlux = true, desactive = false, onActualiser }: CarteConfirmationProps) {
  const resumeId = useId();
  const patienterId = useId();
  // Une demande (confirmation ou refus) partie depuis cette carte tant que le fil coule : le flux de suite n'a pas encore ouvert de message
  // (exécution de l'action en cours côté serveur), la carte n'est pas « interrompue » pour autant.
  const etat = etatCarte(appel, maintenant, { suiviActif: enFlux || (desactive && appel.action !== "aucune") });
  const actif = peutAgir(appel, maintenant) && !desactive;
  const patienter = desactive && etat === "attente";
  const decrit = patienter ? `${resumeId} ${patienterId}` : resumeId;
  const Icone = ICONES[etat];
  const enAttenteDeReponse = etat === "attente" || etat === "execution" || etat === "refus_en_cours";
  const resume = appel.resume.trim();
  const messageErreur = (appel.erreurMessage ?? "").trim();
  const erreur = messageErreur && messageLisible(messageErreur);
  const nomSite = (siteNom ?? "").trim();

  // Garde locale contre le double clic : levée quand le parent remet l'action à zéro (échec de la requête).
  const dejaEnvoye = useRef(false);
  useEffect(() => {
    if (appel.action === "aucune") dejaEnvoye.current = false;
  }, [appel.action, appel.statut]);

  const agir = (fn: (id: string) => void) => {
    if (dejaEnvoye.current || !actif) return;
    dejaEnvoye.current = true;
    fn(appel.id);
  };

  let detail: string | null = null;
  if (etat === "reussie") detail = null;
  else if (etat === "echouee") detail = erreur || resume || TEXTES_APPEL.confirmationEchecDefaut;

  return (
    <section
      data-etat={etat}
      aria-label={`${LIBELLES.confirmationTitre}\u00a0: ${appel.libelle}`}
      className={cn(
        "rounded-lg border-2 bg-card p-3 text-sm shadow-xs sm:p-4",
        etat === "attente" ? "border-primary/60 bg-primary/5" : "border-border",
        etat === "echouee" && "border-destructive/50",
      )}
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
        {LIBELLES.confirmationTitre}
      </p>
      <p className="mt-1 text-base font-semibold break-words text-foreground">{appel.libelle}</p>
      {etat === "attente" && resume !== "" ? <p className="mt-2 text-xs font-medium text-muted-foreground">{LIBELLES.confirmationEffet}</p> : null}
      {resume !== "" && etat !== "echouee" ? (
        <p id={resumeId} className="mt-0.5 whitespace-pre-wrap break-words text-foreground">
          {resume}
        </p>
      ) : (
        <p id={resumeId} className="sr-only">
          {appel.libelle}
        </p>
      )}
      <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        <div>
          <dt className="sr-only">{LIBELLES.confirmationCout}</dt>
          <dd className={cn(enAttenteDeReponse && appel.coutEstimeUsd === null && "flex items-start gap-1.5 text-warning")}>
            {enAttenteDeReponse && appel.coutEstimeUsd === null ? <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> : null}
            <span>{coutEstimeTexte(appel)}</span>
          </dd>
        </div>
        {nomSite !== "" ? (
          <div>
            <dt className="inline">{LIBELLES.confirmationSite}</dt>
            <dd className="inline">
              {"\u00a0: "}
              <span className="font-medium text-foreground">{nomSite}</span>
            </dd>
          </div>
        ) : null}
      </dl>

      <div role="status" aria-live="polite" className={cn("mt-3 flex items-start gap-2 font-medium", COULEURS[etat])}>
        <Icone aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", (etat === "execution" || etat === "refus_en_cours") && "animate-spin motion-reduce:animate-none")} />
        <span>
          {libelleEtatCarte(etat)}
          {detail ? <span className="mt-0.5 block whitespace-pre-wrap font-normal">{detail}</span> : null}
        </span>
      </div>

      {etat === "attente" ? <p className="mt-2 text-xs text-muted-foreground">{LIBELLES.confirmationRisque}</p> : null}

      {enAttenteDeReponse ? (
        <div className="mt-3 flex flex-wrap gap-2 *:flex-1 sm:*:flex-none">
          <Button type="button" size="lg" disabled={!actif} aria-label={`${LIBELLES.confirmer}\u00a0: ${appel.libelle}`} aria-describedby={decrit} onClick={() => agir(onConfirmer)}>
            {LIBELLES.confirmer}
          </Button>
          <Button type="button" size="lg" variant="outline" disabled={!actif} aria-label={`${LIBELLES.refuser}\u00a0: ${appel.libelle}`} aria-describedby={decrit} onClick={() => agir(onRefuser)}>
            {LIBELLES.refuser}
          </Button>
        </div>
      ) : null}
      {patienter ? (
        <p id={patienterId} role="status" className="mt-2 text-xs text-muted-foreground">
          {TEXTES_APPEL.patienterFlux}
        </p>
      ) : null}
      {etat === "interrompue" && onActualiser ? (
        <div className="mt-3">
          <Button type="button" size="lg" variant="outline" aria-label={`${TEXTES_APPEL.actualiser}\u00a0: ${appel.libelle}`} onClick={onActualiser}>
            <RefreshCw aria-hidden="true" className="size-4" />
            {TEXTES_APPEL.actualiser}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

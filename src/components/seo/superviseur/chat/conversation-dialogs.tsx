"use client";

import { Loader2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { CentreSiteRef } from "../centre/centre-sites";
import { LIBELLES } from "./chat-libelles";
import {
  corpsCreation,
  creationValide,
  LIBELLES_CONVERSATIONS,
  messageErreurAction,
  sitesSelectionnables,
  validerTitre,
  type PorteeCreation,
} from "./conversations-logic";

/**
 * Exécute `action` une seule fois à la fois : renvoie vrai si elle a réussi. Le message d'une erreur est transmis à `surErreur`.
 * `enCours` (ref) empêche la double soumission même avant le prochain rendu.
 */
function useSoumission(surSucces: () => void) {
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const enCours = useRef(false);
  async function lancer(action: () => Promise<void> | void) {
    if (enCours.current) return;
    enCours.current = true;
    setEnvoi(true);
    setErreur(null);
    try {
      await action();
      surSucces();
    } catch (err) {
      setErreur(messageErreurAction(err));
    } finally {
      enCours.current = false;
      setEnvoi(false);
    }
  }
  return { envoi, erreur, lancer };
}

function BlocErreur({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

function BoutonEnvoi({ envoi, libelle, disabled, variant }: { envoi: boolean; libelle: string; disabled: boolean; variant?: "default" | "destructive" }) {
  return (
    <Button type="submit" variant={variant} className="w-full sm:w-auto" disabled={disabled || envoi} aria-busy={envoi || undefined}>
      {envoi && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
      {libelle}
    </Button>
  );
}

// ── Création ──────────────────────────────────────────────────

export interface NouvelleConversationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sites: CentreSiteRef[] | undefined;
  /** Rejet = erreur affichée dans le dialogue, qui reste ouvert. */
  onSubmit: (siteId: string | null) => Promise<void> | void;
}

export function NouvelleConversationDialog({ open, onOpenChange, sites, onSubmit }: NouvelleConversationDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <FormulaireCreation sites={sites} onSubmit={onSubmit} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function FormulaireCreation({ sites, onSubmit, onClose }: { sites: CentreSiteRef[] | undefined; onSubmit: NouvelleConversationDialogProps["onSubmit"]; onClose: () => void }) {
  const [portee, setPortee] = useState<PorteeCreation>("tous");
  const [siteId, setSiteId] = useState("");
  const { envoi, erreur, lancer } = useSoumission(onClose);
  const choix = sitesSelectionnables(sites);
  const valide = creationValide(portee, siteId);

  function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!valide) return;
    void lancer(() => onSubmit(corpsCreation(portee, siteId).siteId));
  }

  return (
    <form className="space-y-4" onSubmit={soumettre}>
      <DialogHeader>
        <DialogTitle>{LIBELLES.nouvelleTitre}</DialogTitle>
        <DialogDescription>{LIBELLES.nouvelleDescription}</DialogDescription>
      </DialogHeader>
      <fieldset className="space-y-2" disabled={envoi}>
        <legend className="mb-1 text-sm font-medium">{LIBELLES.porteeLabel}</legend>
        {(
          [
            ["tous", LIBELLES.porteeTous],
            ["site", LIBELLES.porteeSite],
          ] as const
        ).map(([valeur, libelle]) => (
          <label key={valeur} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-10">
            <input
              type="radio"
              name="conversation-portee"
              value={valeur}
              checked={portee === valeur}
              onChange={() => setPortee(valeur)}
              className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            {libelle}
          </label>
        ))}
      </fieldset>
      {portee === "site" && (
        <div className="space-y-1.5">
          <Label htmlFor="conversation-site">{LIBELLES.siteLabel}</Label>
          <NativeSelect
            id="conversation-site"
            value={siteId}
            disabled={envoi || choix.length === 0}
            onChange={(e) => setSiteId(e.target.value)}
            aria-describedby={choix.length === 0 ? "conversation-site-aide" : undefined}
          >
            <option value="">{LIBELLES.siteChoisir}</option>
            {choix.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
          {choix.length === 0 && (
            <p id="conversation-site-aide" className="text-xs text-muted-foreground">
              {sites === undefined ? LIBELLES_CONVERSATIONS.sitesChargement : LIBELLES_CONVERSATIONS.sitesIndisponibles}
            </p>
          )}
        </div>
      )}
      <BlocErreur message={erreur} />
      <DialogFooter className="flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={envoi} onClick={onClose}>
          {LIBELLES.annuler}
        </Button>
        <BoutonEnvoi envoi={envoi} libelle={LIBELLES.creer} disabled={!valide} />
      </DialogFooter>
    </form>
  );
}

// ── Renommer ──────────────────────────────────────────────────

export interface RenommerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titreActuel: string;
  onSubmit: (titre: string) => Promise<void> | void;
}

export function RenommerDialog({ open, onOpenChange, titreActuel, onSubmit }: RenommerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <FormulaireRenommer titreActuel={titreActuel} onSubmit={onSubmit} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function FormulaireRenommer({ titreActuel, onSubmit, onClose }: { titreActuel: string; onSubmit: RenommerDialogProps["onSubmit"]; onClose: () => void }) {
  const [texte, setTexte] = useState(titreActuel);
  const [touche, setTouche] = useState(false);
  const { envoi, erreur, lancer } = useSoumission(onClose);
  const v = validerTitre(texte);
  const erreurChamp = touche && !v.ok ? v.message : null;

  function soumettre(e: FormEvent) {
    e.preventDefault();
    setTouche(true);
    if (!v.ok) return;
    const titre = v.titre;
    void lancer(() => onSubmit(titre));
  }

  return (
    <form className="space-y-4" onSubmit={soumettre}>
      <DialogHeader>
        <DialogTitle>{LIBELLES.renommerTitre}</DialogTitle>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="conversation-titre">{LIBELLES.renommerLabel}</Label>
        <Input
          id="conversation-titre"
          autoComplete="off"
          maxLength={CHAT_LIMITS.titleMaxChars * 2}
          value={texte}
          disabled={envoi}
          aria-invalid={erreurChamp ? true : undefined}
          aria-describedby={erreurChamp ? "conversation-titre-erreur" : undefined}
          onChange={(e) => setTexte(e.target.value)}
          onBlur={() => setTouche(true)}
        />
        {erreurChamp && (
          <p id="conversation-titre-erreur" role="alert" className="text-sm text-destructive">
            {erreurChamp}
          </p>
        )}
      </div>
      <BlocErreur message={erreur} />
      <DialogFooter className="flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={envoi} onClick={onClose}>
          {LIBELLES.annuler}
        </Button>
        <BoutonEnvoi envoi={envoi} libelle={LIBELLES.enregistrer} disabled={!v.ok} />
      </DialogFooter>
    </form>
  );
}

// ── Suppression ───────────────────────────────────────────────

export interface SupprimerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

export function SupprimerDialog({ open, onOpenChange, onConfirm }: SupprimerDialogProps) {
  const annulerRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" initialFocus={annulerRef}>
        <FormulaireSuppression annulerRef={annulerRef} onConfirm={onConfirm} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function FormulaireSuppression({
  annulerRef,
  onConfirm,
  onClose,
}: {
  annulerRef: React.RefObject<HTMLButtonElement | null>;
  onConfirm: SupprimerDialogProps["onConfirm"];
  onClose: () => void;
}) {
  const { envoi, erreur, lancer } = useSoumission(onClose);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void lancer(onConfirm);
      }}
    >
      <DialogHeader>
        <DialogTitle>{LIBELLES.supprimerTitre}</DialogTitle>
        <DialogDescription>{LIBELLES.supprimerTexte}</DialogDescription>
      </DialogHeader>
      <BlocErreur message={erreur} />
      <DialogFooter className="flex-col gap-2 sm:flex-row">
        <Button ref={annulerRef} type="button" variant="outline" className="w-full sm:w-auto" disabled={envoi} onClick={onClose}>
          {LIBELLES.annuler}
        </Button>
        <BoutonEnvoi envoi={envoi} libelle={LIBELLES.supprimerConfirmer} disabled={false} variant="destructive" />
      </DialogFooter>
    </form>
  );
}

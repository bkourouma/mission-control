"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ALREADY_SENT, useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_CHAT_MONTHLY_CAP_USD } from "@/lib/seo/chat/types";
import { creerVerrou } from "../verrou";
import { messageErreurSimple } from "./chat-erreurs";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";
import { formatMontantUsd } from "./chat-formats";
import { plafondInitialSaisie, validerPlafond } from "./budget-logic";

export interface BudgetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  etat: ChatEtatDto | undefined;
  /** `null` : revenir au plafond par défaut. Rejette en cas d'échec : l'erreur est affichée dans le dialogue. */
  onEnregistrer: (plafondUsd: number | null) => Promise<void>;
}

/** Le formulaire est remonté à chaque ouverture (contenu monté seulement quand `open`), ce qui le réinitialise. */
export function BudgetDialog({ open, onOpenChange, etat, onEnregistrer }: BudgetDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <Formulaire etat={etat} onEnregistrer={onEnregistrer} onFermer={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Formulaire({ etat, onEnregistrer, onFermer }: { etat: ChatEtatDto | undefined; onEnregistrer: BudgetDialogProps["onEnregistrer"]; onFermer: () => void }) {
  const [texte, setTexte] = useState(() => plafondInitialSaisie(etat));
  const [touche, setTouche] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreurServeur, setErreurServeur] = useState<string | null>(null);
  const v = validerPlafond(texte);
  const [verrou] = useState(creerVerrou);
  const affiche = useShownRef();
  const erreurChamp = touche && !v.ok ? v.message : null;

  const soumettre = async (valeur: number | null) => {
    if (!verrou.prendre()) return;
    setEnvoi(true);
    setErreurServeur(null);
    try {
      await onEnregistrer(valeur);
      if (affiche.current) onFermer();
    } catch (err) {
      const message = err instanceof Error && err.message === ALREADY_SENT ? ALREADY_SENT : messageErreurSimple(err, "budget");
      if (affiche.current) setErreurServeur(message);
      else toast.error(message);
      verrou.liberer();
      setEnvoi(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTouche(true);
        if (v.ok) void soumettre(v.plafondUsd);
      }}
    >
      <DialogHeader>
        <DialogTitle>{LIBELLES.budgetDialogTitre}</DialogTitle>
        <DialogDescription>{LIBELLES.budgetDialogTexte}</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="chat-budget-plafond">{LIBELLES.budgetLabel}</Label>
        <Input
          id="chat-budget-plafond"
          inputMode="decimal"
          autoComplete="off"
          value={texte}
          disabled={envoi}
          aria-invalid={erreurChamp ? true : undefined}
          aria-describedby={erreurChamp ? "chat-budget-erreur" : undefined}
          onChange={(e) => setTexte(e.target.value)}
          onBlur={() => setTouche(true)}
          placeholder="ex. 10"
        />
        {erreurChamp && (
          <p id="chat-budget-erreur" role="alert" className="text-sm text-destructive">
            {erreurChamp}
          </p>
        )}
      </div>
      {erreurServeur && (
        <p role="alert" className="text-sm text-destructive">
          {erreurServeur}
        </p>
      )}
      <SendingNote active={envoi} />
      <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button type="button" variant="ghost" className="w-full sm:mr-auto sm:w-auto" disabled={envoi} onClick={() => void soumettre(null)}>
          {LIBELLES.budgetDefaut} ({formatMontantUsd(DEFAULT_CHAT_MONTHLY_CAP_USD)})
        </Button>
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onFermer}>
          {exitLabel(envoi)}
        </Button>
        <Button type="submit" className="w-full sm:w-auto" disabled={envoi || !v.ok}>
          {envoi && <Loader2 className="animate-spin" aria-hidden />}
          {LIBELLES.enregistrer}
        </Button>
      </DialogFooter>
    </form>
  );
}

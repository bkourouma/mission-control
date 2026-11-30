"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { libelleActionJournal, plafondParDefaut, validerPlafondRelance } from "./journal-logic";

/**
 * Confirmation d'une relance PAYANTE. Le plafond est pré-rempli avec le dernier coût connu ; « Relancer » reste
 * désactivé tant que le plafond n'est pas un nombre > 0. Le formulaire est remonté à chaque ouverture (clé = exécution).
 */
export function JournalRelanceDialog({
  cible,
  onConfirm,
  onCancel,
  busy,
}: {
  cible: { actionId: string; siteNom: string; coutConnu: number | null; key: string } | null;
  busy: boolean;
  onConfirm: (plafond: number) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={cible !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {cible && <Formulaire key={cible.key} cible={cible} busy={busy} onConfirm={onConfirm} onCancel={onCancel} />}
      </DialogContent>
    </Dialog>
  );
}

function Formulaire({
  cible,
  busy,
  onConfirm,
  onCancel,
}: {
  cible: { actionId: string; siteNom: string; coutConnu: number | null };
  busy: boolean;
  onConfirm: (plafond: number) => void;
  onCancel: () => void;
}) {
  const [texte, setTexte] = useState(plafondParDefaut(cible.coutConnu));
  const [touche, setTouche] = useState(false);
  const v = validerPlafondRelance(texte);
  const erreur = touche && !v.ok ? v.erreur : null;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTouche(true);
        if (v.ok && !busy) onConfirm(v.valeur);
      }}
    >
      <DialogHeader>
        <DialogTitle>Relancer « {libelleActionJournal(cible.actionId)} » ?</DialogTitle>
        <DialogDescription>
          Site : {cible.siteNom}. Cette action est payante (DataForSEO, IA ou Claude) : la relancer entraîne une nouvelle dépense.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="journal-plafond">Plafond de dépense (en dollars)</Label>
        <Input
          id="journal-plafond"
          inputMode="decimal"
          autoComplete="off"
          value={texte}
          disabled={busy}
          aria-invalid={erreur ? true : undefined}
          aria-describedby="journal-plafond-aide"
          onChange={(e) => setTexte(e.target.value)}
          onBlur={() => setTouche(true)}
          placeholder="ex. 2,50"
        />
        <p id="journal-plafond-aide" className="text-xs text-muted-foreground">
          {cible.coutConnu !== null
            ? "Pré-rempli avec le dernier coût connu pour cette action sur ce site. "
            : "Aucun coût connu pour cette action sur ce site : fixez vous-même le maximum. "}
          Si le coût estimé dépasse ce plafond, rien n&apos;est lancé.
        </p>
        {erreur && (
          <p role="alert" className="text-sm text-destructive">
            {erreur}
          </p>
        )}
      </div>
      <DialogFooter className="flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={busy} onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" className="w-full sm:w-auto" disabled={busy || !v.ok}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Relancer
        </Button>
      </DialogFooter>
    </form>
  );
}

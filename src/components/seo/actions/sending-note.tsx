/** Rappel affiché dans une fenêtre pendant l'envoi : la fermer est toujours possible, et n'annule pas la demande partie. */
export function SendingNote({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      Envoi en cours… Vous pouvez fermer cette fenêtre : la demande déjà partie continue.
    </p>
  );
}

/** Pendant l'envoi, le bouton de sortie ferme la fenêtre sans rien annuler : il ne peut plus s'appeler « Annuler ». */
export const exitLabel = (sending: boolean): string => (sending ? "Fermer" : "Annuler");

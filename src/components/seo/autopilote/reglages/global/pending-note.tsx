/** (Le rôle « status » est posé par l'appelant : le bandeau d'état général l'a déjà.) Mention près d'un bouton d'action immédiate : l'état affiché au-dessus ne change qu'à la réponse du serveur. */
export function PendingNote({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <p className="text-sm font-medium">
      Demande en cours… L&apos;état affiché changera à la réponse du serveur.
    </p>
  );
}

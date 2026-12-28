/** Commandes d'installation du programme qui envoie les sessions du PC : repliées, pour la personne technique. */
export function TechHelp() {
  return (
    <details className="w-full max-w-xl min-w-0 rounded-lg border border-border bg-card text-left text-sm">
      <summary className="flex min-h-10 cursor-pointer items-center rounded-lg px-3 py-2 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
        Aide pour la personne technique
      </summary>
      <div className="space-y-2 border-t border-border p-3 text-muted-foreground">
        <p>Sur le PC, dans le dossier du tableau de bord. Essai qui n&apos;envoie rien :</p>
        <pre className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">node scripts/sync-claude-sessions.mjs --dry-run</pre>
        <p>Envoi en continu :</p>
        <pre className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">node scripts/sync-claude-sessions.mjs --watch</pre>
        <p>
          Réglages (adresse, jeton, démarrage automatique) : <code className="font-mono text-xs [overflow-wrap:anywhere]">docs/SESSIONS.md</code>.
        </p>
      </div>
    </details>
  );
}

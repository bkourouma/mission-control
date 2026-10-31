/** Petit bloc repliable « Détail technique » : seul endroit où le nom exact d'un réglage du serveur peut apparaître. */
export function TechnicalDetail({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <details className="mt-1 text-xs text-muted-foreground">
      <summary className="inline-flex min-h-9 cursor-pointer items-center pointer-coarse:min-h-11">Détail technique</summary>
      <p className="mt-1 max-w-prose break-words">{text}</p>
    </details>
  );
}

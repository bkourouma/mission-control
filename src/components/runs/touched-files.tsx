/** Les fichiers que Claude a modifiés : la liste défile au-delà d'une certaine hauteur plutôt que d'allonger la page. */
export function TouchedFiles({ files, note }: { files: string[]; note?: string }) {
  if (files.length === 0) return null;
  const s = files.length > 1 ? "s" : "";
  return (
    <section aria-label="Fichiers modifiés" className="space-y-2 rounded-xl border border-border bg-card p-4">
      <h2 className="type-card-title">
        {files.length} fichier{s} modifié{s}
        {note && <span className="type-caption font-normal text-muted-foreground"> ({note})</span>}
      </h2>
      <ul tabIndex={0} aria-label="Liste des fichiers modifiés" className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {files.map((f) => (
          <li key={f} className="min-w-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
            {f}
          </li>
        ))}
      </ul>
    </section>
  );
}

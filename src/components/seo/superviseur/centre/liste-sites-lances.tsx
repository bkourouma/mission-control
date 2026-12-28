/** Mention d'un site choisi avant un filtre qui, depuis, le cache de la grille. */
export const SITE_MASQUE = "Non affiché à cause du filtre";

/** Noms de tous les sites qu'un lancement va réellement toucher ; ceux que le filtre cache sont signalés. */
export function ListeSitesLances({ siteIds, masques, nomSite }: { siteIds: readonly string[]; masques: readonly string[]; nomSite: (siteId: string) => string }) {
  return (
    <ul aria-label="Sites concernés" tabIndex={0} className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-border px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      {siteIds.map((id) => (
        <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 break-words font-medium">{nomSite(id)}</span>
          {masques.includes(id) && <span className="text-xs text-muted-foreground">{SITE_MASQUE}</span>}
        </li>
      ))}
    </ul>
  );
}

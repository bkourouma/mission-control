/** Lien vers l'écran d'optimisation d'une page (PUR : importable par les composants client). Réexporté par `gsc-opportunities.ts`. */

/** `/seo/<site>/redaction/optimiser?url=<page>[&motcle=<mot-clé>]`, tout encodé ; le mot-clé est omis s'il est vide. */
export function optimizePageHref(siteId: string, pageUrl: string, keyword?: string | null): string {
  const base = `/seo/${encodeURIComponent(siteId)}/redaction/optimiser?url=${encodeURIComponent(pageUrl)}`;
  const kw = keyword?.trim();
  return kw ? `${base}&motcle=${encodeURIComponent(kw)}` : base;
}

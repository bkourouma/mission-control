/** Entrée de menu de la page « Contenus » (libellé et chemin repris par le menu du module, dans `components/seo/shell/nav-items.ts`). */
export const CONTENT_INVENTORY_NAV = {
  label: "Contenus",
  href: (siteId: string) => `/seo/${encodeURIComponent(siteId)}/contenus`,
} as const;

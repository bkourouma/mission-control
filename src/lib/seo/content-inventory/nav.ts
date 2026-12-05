/** Entrée de menu de la page « Contenus » (ajoutée au menu par le lot 8). */
export const CONTENT_INVENTORY_NAV = {
  label: "Contenus",
  href: (siteId: string) => `/seo/${encodeURIComponent(siteId)}/contenus`,
} as const;

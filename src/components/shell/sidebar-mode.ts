/**
 * Barre latérale : repliée (rail) ou dépliée (logique pure, testée dans sidebar-mode.test.ts).
 * La largeur et les éléments montrés sont pilotés en CSS (sidebar-css.ts) : un attribut posé sur <html> avant le
 * premier affichage porte le choix mémorisé ; sans attribut, la largeur de l'écran décide. Aucun saut au chargement.
 * Le module SEO a sa propre navigation : la barre y reste repliée plus longtemps, et le choix y est mémorisé à part.
 */

export type SidebarChoice = "rail" | "expanded";
export type SidebarContext = "seo" | "default";
export type SidebarMode = SidebarChoice | "auto" | "auto-seo";

export const STORAGE_KEYS: Record<SidebarContext, string> = {
  default: "mc.sidebar.default",
  seo: "mc.sidebar.seo",
};

/** Seuils du mode automatique (`lg` et `2xl` de Tailwind). */
export const AUTO_QUERIES: Record<SidebarContext, string> = {
  default: "(min-width: 64rem)",
  seo: "(min-width: 96rem)",
};

export function sidebarContext(pathname: string): SidebarContext {
  return pathname === "/seo" || pathname.startsWith("/seo/") ? "seo" : "default";
}

export function parseChoice(value: string | null | undefined): SidebarChoice | null {
  return value === "rail" || value === "expanded" ? value : null;
}

export function sidebarMode(choice: SidebarChoice | null, context: SidebarContext): SidebarMode {
  return choice ?? (context === "seo" ? "auto-seo" : "auto");
}

/** La barre est-elle repliée à l'écran ? `wide` : la requête AUTO_QUERIES du contexte est vraie. */
export function isRail(mode: SidebarMode, wide: boolean): boolean {
  if (mode === "rail") return true;
  if (mode === "expanded") return false;
  return !wide;
}

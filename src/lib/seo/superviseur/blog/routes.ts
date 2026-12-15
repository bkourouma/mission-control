import type { SiteBlogProfile } from "./types";

/** Préfixe de la route publique des articles d'un site (sans barre finale). */
export function blogRoutePrefix(profile: Pick<SiteBlogProfile, "formatKind" | "routePrefix">): string {
  if (profile.routePrefix) return profile.routePrefix.replace(/\/+$/, "");
  return profile.formatKind === "MDX" ? "/ressources/blog" : "/blog";
}

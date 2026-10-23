/**
 * Accès de démonstration au réglage « Structure » : en mémoire, par instance, sans appel réseau.
 * La sauvegarde applique le schéma du contrat, comme le fera l'accès réel.
 */
import { ApiError } from "@/lib/api-client";
import { brandingUpdateSchema, DEFAULT_BRANDING } from "@/lib/seo/reports/types";
import type { BrandingApi, BrandingState } from "./api-types";

export function createDemoBrandingApi(options: { now?: Date } = {}): BrandingApi {
  const now = options.now ?? new Date();
  let state: BrandingState = {
    branding: { ...DEFAULT_BRANDING, hasLogo: false, logoMime: null, updatedAt: null },
    logoSrc: null,
  };
  const copy = (): BrandingState => ({ branding: { ...state.branding }, logoSrc: state.logoSrc });

  return {
    demo: true,
    async getBranding() {
      return copy();
    },
    async saveBranding(update) {
      const parsed = brandingUpdateSchema.safeParse(update);
      if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Réglage invalide.");
      const v = parsed.data;
      let { hasLogo, logoMime } = state.branding;
      let { logoSrc } = state;
      if (v.logo === null) {
        hasLogo = false;
        logoMime = null;
        logoSrc = null;
      } else if (v.logo) {
        hasLogo = true;
        logoMime = v.logo.mime;
        logoSrc = `data:${v.logo.mime};base64,${v.logo.data}`;
      }
      state = {
        branding: { name: v.name, primaryColor: v.primaryColor, accentColor: v.accentColor, hasLogo, logoMime, updatedAt: now.toISOString() },
        logoSrc,
      };
      return copy();
    },
  };
}

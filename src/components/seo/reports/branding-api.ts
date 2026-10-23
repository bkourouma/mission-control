/**
 * Accès réel au réglage « Structure » (logo et couleurs) : routes `/api/seo/branding`.
 *
 * Le serveur ne renvoie jamais le contenu du logo dans le réglage : il est servi à part par `/api/seo/branding/logo`.
 * Le paramètre `v` (date de dernière modification) ne sert qu'à renouveler le cache du navigateur après un changement.
 */
import { api } from "@/lib/api-client";
import type { BrandingUpdate, SeoBrandingDto } from "@/lib/seo/reports/types";
import type { BrandingApi, BrandingState } from "./api-types";

export const BRANDING_URL = "/api/seo/branding";

export function brandingStateOf(branding: SeoBrandingDto): BrandingState {
  return {
    branding,
    logoSrc: branding.hasLogo ? `${BRANDING_URL}/logo?v=${encodeURIComponent(branding.updatedAt ?? "")}` : null,
  };
}

export function createRemoteBrandingApi(): BrandingApi {
  return {
    demo: false,
    async getBranding() {
      return brandingStateOf((await api<{ branding: SeoBrandingDto }>(BRANDING_URL)).branding);
    },
    async saveBranding(update: BrandingUpdate) {
      return brandingStateOf((await api<{ branding: SeoBrandingDto }>(BRANDING_URL, { method: "PUT", body: update })).branding);
    },
  };
}

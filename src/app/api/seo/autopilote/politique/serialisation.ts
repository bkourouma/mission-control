import type { AutopilotGlobalPolicy, AutopilotSiteOverride } from "@/lib/seo/autopilote/types";
import type { GlobalPolicyDto, SiteOverrideDto } from "@/components/seo/autopilote/reglages/types";

/** Conversion des dates en texte ISO pour les réponses JSON. */

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toGlobalDto(p: AutopilotGlobalPolicy): GlobalPolicyDto {
  return { ...p, authSwitchedAt: iso(p.authSwitchedAt), updatedAt: iso(p.updatedAt) };
}

export function toOverrideDto(o: AutopilotSiteOverride): SiteOverrideDto {
  return { ...o, pausedAt: iso(o.pausedAt), updatedAt: iso(o.updatedAt) };
}

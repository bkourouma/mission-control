import type { NextRequest } from "next/server";
import { getSiteProfileRecord, saveSiteProfileRecord, type SiteProfileRecord } from "@/lib/seo/writing/profile";
import { json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";
import { EMPTY_WRITING_PROFILE, siteWritingProfileSchema, type SiteWritingProfile } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

interface ProfileResponse {
  profile: SiteWritingProfile;
  exists: boolean;
  updatedAt: string | null;
}

function toResponse(record: SiteProfileRecord | null): ProfileResponse {
  if (!record) return { profile: { ...EMPTY_WRITING_PROFILE, avoidWords: [] }, exists: false, updatedAt: null };
  return { profile: record.profile, exists: true, updatedAt: record.updatedAt.toISOString() };
}

/** Fiche de rédaction du site (fiche vide tant qu'elle n'a pas été enregistrée). */
export const GET = writingHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/fiche-site">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  return json(toResponse(await getSiteProfileRecord(site.id)));
});

/** Enregistre la fiche entière du site. */
export const PUT = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/fiche-site">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  const body = await readBody(req, siteWritingProfileSchema);
  return json(toResponse(await saveSiteProfileRecord(site.id, body)));
});

import type { NextRequest } from "next/server";
import { assertAiConfigured, defaultAiPort } from "@/lib/seo/writing/ai-port";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { proposeTitlesAndDescriptions } from "@/lib/seo/writing/titles";
import { titleProposalsRequestSchema } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

/** Propose trois titres et trois meta descriptions (un appel IA), avec le contrôle de longueur de chaque proposition. */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/titres">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const body = await readBody(req, titleProposalsRequestSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  const profile = await getSiteProfile(site.id);
  const { proposals, costUsd, model } = await proposeTitlesAndDescriptions(
    { keyword: body.keyword, title: body.title, content: body.content, site: { id: site.id, name: site.name, domain: site.domain }, profile },
    { signal: req.signal },
  );
  return json({ titles: proposals.titles, descriptions: proposals.descriptions, costUsd, model });
});

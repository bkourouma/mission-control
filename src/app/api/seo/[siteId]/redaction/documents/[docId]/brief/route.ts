import type { NextRequest } from "next/server";
import { z } from "zod";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { HttpError } from "@/lib/http";
import { assertAiConfigured, defaultAiPort } from "@/lib/seo/writing/ai-port";
import { generateBrief } from "@/lib/seo/writing/brief";
import { getDocument, updateDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

const briefRequestSchema = z.object({ refresh: z.boolean({ error: "Le champ refresh doit être vrai ou faux." }).optional() });

/**
 * Construit le brief du document à partir des 10 premiers résultats de Google, puis l'enregistre dans le document.
 * Actions payantes (relevé des résultats, appel IA) : site actif, IA configurée et plafond mensuel d'IA non atteint vérifiés avant toute dépense.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/brief">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const body = await readBody(req, briefRequestSchema, { allowEmpty: true });
  const document = await getDocument(site.id, docId);

  const locationCode = document.locationCode ?? locationCodeForCountry(site.country);
  if (!locationCode) throw new HttpError(400, "Indiquez le pays du document (ou du site) pour relever les résultats de Google.");

  const profile = await getSiteProfile(site.id);
  const result = await generateBrief(
    {
      site: { id: site.id, name: site.name, domain: site.domain, country: site.country, language: site.language },
      documentId: document.id,
      keyword: document.keyword,
      locationCode,
      languageCode: document.languageCode,
      profile,
      refresh: body.refresh,
    },
    { ai: defaultAiPort },
  );
  await updateDocument(site.id, document.id, { brief: result.brief });
  return json({ brief: result.brief, unreadable: result.unreadable, serp: result.serp, costUsd: { serp: result.serp.costUsd, ai: result.aiCostUsd } });
});

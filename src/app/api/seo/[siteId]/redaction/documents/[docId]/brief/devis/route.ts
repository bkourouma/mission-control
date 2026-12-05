import type { NextRequest } from "next/server";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { defaultAiPort } from "@/lib/seo/writing/ai-port";
import { getBriefQuote } from "@/lib/seo/writing/brief-quote";
import { getDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { json, loadSite, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Devis de la construction du brief : relevé Google en cache ou non, coût maximal estimé (relevé + IA), reste du plafond d'IA et
 * obstacle éventuel (`block`). Aucun effet de bord, aucune dépense : un site archivé ou une IA absente ne sont pas des erreurs ici,
 * ils sont rapportés dans `block`. `?refresh=1` (ou `true`) : devis d'un nouveau relevé (cache ignoré, relevé en direct compté),
 * comme la construction avec `refresh: true`. Réponse : `{ quote }`.
 */
export const GET = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/brief/devis">) => {
  const { siteId, docId } = await ctx.params;
  const flag = req.nextUrl.searchParams.get("refresh");
  const refresh = flag === "1" || flag === "true";
  const site = await loadSite(siteId);
  const document = await getDocument(site.id, docId);
  const locationCode = document.locationCode ?? locationCodeForCountry(site.country) ?? null;
  const profile = await getSiteProfile(site.id);
  const quote = await getBriefQuote({ site, keyword: document.keyword, locationCode, languageCode: document.languageCode, profile, refresh }, { ai: defaultAiPort });
  return json({ quote });
});

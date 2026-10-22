import type { NextRequest } from "next/server";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import { normalizeHost } from "@/lib/search";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { assertAiConfigured, defaultAiPort } from "@/lib/seo/writing/ai-port";
import { createDocument } from "@/lib/seo/writing/documents";
import { analyzePage } from "@/lib/seo/writing/optimize";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { MAX_TITLE_LENGTH, pageOptimizationRequestSchema } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

/** Refuse, avant tout contrôle de l'IA, une adresse qui n'appartient pas au domaine du site (la lecture elle-même revérifie chaque saut). */
function assertUrlInSite(url: string, siteDomain: string): void {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new FetchGuardError("BAD_URL", "Adresse illisible.");
  }
  if (normalizeHost(host) !== normalizeHost(siteDomain)) {
    throw new FetchGuardError("OUT_OF_SCOPE", "Cette adresse n'appartient pas au domaine du site.");
  }
}

/**
 * Optimise une page du site : lit la page (adresse limitée au domaine du site), calcule les notes si elles sont disponibles,
 * demande des corrections à l'IA (un seul appel), puis crée le document « page optimisée ».
 * Le document n'est créé qu'une fois l'analyse réussie, pour ne laisser aucun document orphelin.
 * Les corrections proposées ne sont pas enregistrées : elles ne sont renvoyées qu'à cette création.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/optimiser">) => {
  const { siteId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  const body = await readBody(req, pageOptimizationRequestSchema, { maxBytes: WRITING_BODY_MAX_BYTES });
  // L'adresse est contrôlée avant l'IA : une page hors du site reçoit le bon message même sans clé IA ni budget.
  assertUrlInSite(body.url, site.domain);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const profile = await getSiteProfile(site.id);

  const result = await analyzePage({ site, url: body.url, keyword: body.keyword, profile });

  const document = await createDocument(
    site,
    {
      keyword: result.keyword,
      title: (result.page.title || result.keyword).slice(0, MAX_TITLE_LENGTH),
      type: "OPTIMIZED_PAGE",
      sourceUrl: body.url,
      locationCode: locationCodeForCountry(site.country),
      languageCode: languageCodeFor(site.language),
    },
    { content: result.html },
  );
  return json({ document, scores: result.scores, suggestions: result.suggestions, costUsd: result.costUsd }, 201);
});

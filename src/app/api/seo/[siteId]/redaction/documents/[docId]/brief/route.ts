import type { NextRequest } from "next/server";
import { z } from "zod";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { HttpError } from "@/lib/http";
import { assertAiConfigured, defaultAiPort } from "@/lib/seo/writing/ai-port";
import { BriefAiStepError, briefHasContent, generateBrief } from "@/lib/seo/writing/brief";
import { briefCostChangedMessage, getBriefQuote } from "@/lib/seo/writing/brief-quote";
import { getDocument, updateDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

const briefRequestSchema = z.object({
  refresh: z.boolean({ error: "Le champ refresh doit être vrai ou faux." }).optional(),
  /** Total du devis que l'utilisateur a confirmé (voir `GET …/brief/devis`). Facultatif pour les appels antérieurs au devis. */
  maxCostUsd: z.number({ error: "Le montant maximal confirmé est invalide." }).finite().min(0, "Le montant maximal confirmé est invalide.").optional(),
});

/**
 * Construit le brief du document à partir des 10 premiers résultats de Google, puis l'enregistre dans le document.
 * Actions payantes (relevé des résultats, appel IA) : site actif, IA configurée et plafond mensuel d'IA non atteint vérifiés avant toute dépense.
 * Avec `maxCostUsd` (devis confirmé) : 409 `cost_changed`, avec le devis à jour, si l'estimation dépasse désormais ce montant.
 * L'estimation tient compte de `refresh` (relevé en direct compté même si un relevé est en cache), comme `GET …/brief/devis?refresh=1`.
 * Échec de l'appel IA après la lecture des pages : statut de l'erreur IA, `{ error, code: "brief_ai_failed", reading }` ; le message
 * dit que le brief précédent est conservé tel quel (rien n'est enregistré) et `reading` donne le bilan de lecture de cette tentative.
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
  if (body.maxCostUsd !== undefined) {
    const quote = await getBriefQuote({ site, keyword: document.keyword, locationCode, languageCode: document.languageCode, profile, refresh: body.refresh === true }, { ai: defaultAiPort });
    const changed = briefCostChangedMessage(quote, body.maxCostUsd);
    if (changed) return json({ error: changed, code: "cost_changed", quote }, 409);
  }
  let result: Awaited<ReturnType<typeof generateBrief>>;
  try {
    result = await generateBrief(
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
  } catch (err) {
    // Échec à l'étape IA (pages déjà lues) : le document n'est pas modifié ; le message le dit et le bilan de lecture l'accompagne.
    if (err instanceof BriefAiStepError) {
      return json({ error: err.messageFor(briefHasContent(document.brief)), code: "brief_ai_failed", reading: err.reading }, err.status);
    }
    throw err;
  }
  await updateDocument(site.id, document.id, { brief: result.brief });
  return json({
    brief: result.brief,
    unreadable: result.unreadable,
    reading: result.reading,
    serp: result.serp,
    costUsd: { serp: result.serp.costUsd, ai: result.aiCostUsd },
  });
});

import type { NextRequest } from "next/server";
import { defaultAiPort, assertAiConfigured } from "@/lib/seo/writing/ai-port";
import { briefIsUsable } from "@/lib/seo/writing/article";
import { getDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";
import { streamSelectionCommand } from "@/lib/seo/writing/selection";
import { sseResponse } from "@/lib/seo/writing/sse-response";
import { selectionCommandRequestSchema } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

/**
 * Commande de l'assistant sur une sélection (reformuler, développer, résumer, continuer, question), en flux.
 * Les échecs avant le flux (corps invalide, site, IA, document) sont des réponses JSON ordinaires ; ensuite, un
 * échec (plafond atteint compris) sort en événement `error`. Rien n'est enregistré : l'écran insère le texte après
 * validation, puis l'enregistre par la route des versions.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/commande">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const body = await readBody(req, selectionCommandRequestSchema);
  const document = await getDocument(site.id, docId);
  const profile = await getSiteProfile(site.id);
  const brief = briefIsUsable(document.brief) ? document.brief : null;

  return sseResponse({
    signal: req.signal,
    run: async (sse) => {
      const outcome = await streamSelectionCommand(sse, {
        command: body.command,
        selection: body.selection,
        context: body.context,
        question: body.question,
        instruction: body.instruction,
        keyword: document.keyword,
        site: { id: site.id, name: site.name, domain: site.domain },
        profile,
        brief,
        documentId: document.id,
      });
      sse.emit({
        type: "done",
        html: outcome.html,
        command: body.command,
        usage: { costUsd: outcome.costUsd, inputTokens: outcome.inputTokens, outputTokens: outcome.outputTokens, model: outcome.model },
        truncated: outcome.truncated,
        aborted: outcome.aborted,
      });
    },
  });
});

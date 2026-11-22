import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { defaultAiPort, assertAiConfigured } from "@/lib/seo/writing/ai-port";
import { ArticleStreamError, briefIsUsable, streamArticle, type ArticleOutcome } from "@/lib/seo/writing/article";
import { getDocument, saveVersion, updateDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";
import { sseResponse } from "@/lib/seo/writing/sse-response";
import { MAX_INSTRUCTION_LENGTH, isBriefValidated, type WritingVersionKind } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/generer">;

/** Au-delà de cette durée, un statut « en cours » est considéré comme périmé (génération interrompue sans nettoyage). */
const GENERATION_STALE_MS = 10 * 60 * 1000;

const bodySchema = z.object({
  instruction: z
    .string({ error: "La consigne doit être un texte." })
    .trim()
    .max(MAX_INSTRUCTION_LENGTH, `La consigne ne peut pas dépasser ${MAX_INSTRUCTION_LENGTH} caractères.`)
    .optional(),
});

const AI_GENERATION: WritingVersionKind = "AI_GENERATION";

/**
 * Génère l'article en flux (server-sent events) à partir du brief du document et de la fiche du site.
 *
 * Tous les contrôles (site, IA configurée, brief, génération déjà en cours) précèdent l'ouverture du flux et
 * échouent en JSON ordinaire. Un plafond de dépense atteint au moment de l'appel IA est signalé dans le flux
 * par l'événement `error` (statut 402), car le flux est déjà ouvert à ce stade.
 * Le texte reçu est toujours conservé, même en cas d'annulation ou d'erreur : le coût est déjà payé.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const { instruction } = await readBody(req, bodySchema, { allowEmpty: true });

  const document = await getDocument(site.id, docId);
  if (!briefIsUsable(document.brief)) {
    throw new HttpError(409, "Générez d'abord le brief de ce document avant de rédiger l'article.");
  }
  // Comme l'écran : la génération n'est possible que sur un brief validé et inchangé depuis sa validation.
  if (!isBriefValidated(document.brief)) {
    throw new HttpError(409, "Validez d'abord le brief de ce document avant de rédiger l'article.");
  }
  if (document.status === "GENERATING" && Date.now() - new Date(document.updatedAt).getTime() < GENERATION_STALE_MS) {
    throw new HttpError(409, "Une génération est déjà en cours pour ce document.");
  }
  const profile = await getSiteProfile(site.id);

  return sseResponse({
    signal: req.signal,
    async run({ emit, signal }) {
      await updateDocument(site.id, document.id, { status: "GENERATING" });
      let settled = false;
      try {
        let outcome: ArticleOutcome;
        try {
          outcome = await streamArticle(
            { emit, signal },
            {
              site: { id: site.id, name: site.name, domain: site.domain },
              profile,
              brief: document.brief,
              keyword: document.keyword,
              title: document.title,
              documentId: document.id,
              instruction,
            },
            { signal },
          );
        } catch (err) {
          if (err instanceof ArticleStreamError) {
            if (err.partialHtml.trim()) {
              await saveVersion(site.id, document.id, { kind: AI_GENERATION, label: "Génération interrompue par une erreur", title: document.title, content: err.partialHtml });
            }
            throw err.cause;
          }
          throw err;
        }

        let version = null;
        if (outcome.html.trim()) {
          const saved = await saveVersion(site.id, document.id, {
            kind: AI_GENERATION,
            label: outcome.aborted ? "Génération interrompue" : "Génération IA",
            title: document.title,
            content: outcome.html,
          });
          version = saved.version;
        }
        // Le statut revient à « brouillon » avant l'événement final, pour que le document renvoyé soit à jour.
        const finalDocument = await updateDocument(site.id, document.id, { status: "DRAFT" });
        settled = true;
        emit({ type: "done", document: finalDocument, version, usage: usageOf(outcome), truncated: outcome.truncated, aborted: outcome.aborted });
      } finally {
        if (!settled) await updateDocument(site.id, document.id, { status: "DRAFT" }).catch(() => undefined);
      }
    },
  });
});

function usageOf(outcome: ArticleOutcome) {
  return { costUsd: outcome.costUsd, inputTokens: outcome.inputTokens, outputTokens: outcome.outputTokens, model: outcome.model };
}

import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { getAiSpend } from "@/lib/seo/ai/spend";
import { defaultAiPort, assertAiConfigured } from "@/lib/seo/writing/ai-port";
import { ArticleStreamError, briefIsUsable, emptyArticleError, quoteArticle, streamArticle, type ArticleInput, type ArticleOutcome } from "@/lib/seo/writing/article";
import { getDocument, saveVersion, updateDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";
import { sseResponse } from "@/lib/seo/writing/sse-response";
import { MAX_INSTRUCTION_LENGTH, type WritingVersionKind } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/generer">;

/** Au-delà de cette durée, un statut « en cours » est considéré comme périmé (génération interrompue sans nettoyage). */
const GENERATION_STALE_MS = 10 * 60 * 1000;

/**
 * Statut de l'événement `error` d'un article INCOMPLET (limite de longueur atteinte, texte reçu conservé).
 * L'écran (`ARTICLE_INCOMPLETE_STATUS` de `generation-logic.ts`, même valeur, vérifiée par le test d'intégration) le
 * reconnaît pour proposer de continuer ou de régénérer au lieu d'annoncer un succès. Non exporté : un fichier de route
 * n'exporte que ses méthodes et sa configuration.
 */
const ARTICLE_INCOMPLETE_STATUS = 413;

const bodySchema = z.object({
  instruction: z
    .string({ error: "La consigne doit être un texte." })
    .trim()
    .max(MAX_INSTRUCTION_LENGTH, `La consigne ne peut pas dépasser ${MAX_INSTRUCTION_LENGTH} caractères.`)
    .optional(),
  /**
   * Coût maximal confirmé pour le PREMIER appel (`firstAttemptMaxCostUsd` du devis `GET`). Facultatif : sans lui (superviseur,
   * appelants antérieurs au devis), aucun contrôle de devis. Avec lui : 409 `cost_changed` si l'estimation le dépasse désormais.
   */
  maxCostUsd: z.number({ error: "Le montant maximal confirmé est invalide." }).finite().min(0, "Le montant maximal confirmé est invalide.").optional(),
});

/** Écart toléré entre l'estimation au lancement et le montant confirmé (arrondis de calcul). */
const COST_EPSILON_USD = 1e-9;

const AI_GENERATION: WritingVersionKind = "AI_GENERATION";
const INCOMPLETE_LABEL = "Génération incomplète (limite de longueur atteinte)";

/** Document du site dont le brief permet la rédaction (409 sinon). */
async function loadBriefedDocument(siteId: string, docId: string) {
  const document = await getDocument(siteId, docId);
  if (!briefIsUsable(document.brief)) {
    throw new HttpError(409, "Générez d'abord le brief de ce document avant de rédiger l'article.");
  }
  return document;
}

type ArticleDocument = Awaited<ReturnType<typeof loadBriefedDocument>>;
type ArticleSite = Awaited<ReturnType<typeof loadSite>>;

function articleInput(site: ArticleSite, document: ArticleDocument, profile: ArticleInput["profile"], instruction?: string): ArticleInput {
  return {
    site: { id: site.id, name: site.name, domain: site.domain },
    profile,
    brief: document.brief,
    keyword: document.keyword,
    title: document.title,
    documentId: document.id,
    instruction,
    sources: document.sources,
  };
}

/** Devis renvoyé à l'écran (`GET`, et 409 `cost_changed` du `POST`) : estimation, première tentative et état du plafond. */
async function quoteView(input: ArticleInput) {
  const quote = quoteArticle(input, defaultAiPort.getAiState().model);
  const spend = await getAiSpend();
  const blocked =
    spend.spentUsd + quote.firstAttemptMaxCostUsd > spend.capUsd
      ? `Le plafond mensuel d'IA ne permet pas cette génération : ${spend.spentUsd.toFixed(2)} $ dépensés en ${spend.month} sur un plafond de ${spend.capUsd.toFixed(2)} $ (coût maximal estimé de l'appel : ${quote.firstAttemptMaxCostUsd.toFixed(2)} $). Relevez le plafond dans Paramètres › IA ou attendez le mois suivant.`
      : null;
  return {
    model: quote.model,
    maxCostUsd: quote.maxCostUsd,
    firstAttemptMaxCostUsd: quote.firstAttemptMaxCostUsd,
    maxOutputTokens: quote.maxOutputTokens,
    spentUsd: spend.spentUsd,
    capUsd: spend.capUsd,
    remainingUsd: spend.remainingUsd,
    blocked,
  };
}

/** « 0,0123 $ » : montant d'un message de refus (au dix-millième, pour que deux montants proches restent distincts). */
function usdText(value: number): string {
  return `${Math.max(0, value).toFixed(4).replace(".", ",")} $`;
}

/**
 * Devis de la génération, sans appel à l'IA ni écriture : `{ quote }` avec le coût maximal estimé (relance automatique
 * comprise), celui de la première tentative, et l'état du plafond mensuel. `blocked` porte le message du refus quand la
 * première tentative ne tiendrait pas dans le plafond (même calcul que le contrôle du client IA juste avant l'appel).
 */
export const GET = writingHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  const document = await loadBriefedDocument(site.id, docId);
  const profile = await getSiteProfile(site.id);
  return json({ quote: await quoteView(articleInput(site, document, profile)) });
});

/**
 * Génère l'article en flux (server-sent events) à partir du brief du document et de la fiche du site.
 *
 * Tous les contrôles (site, IA configurée, brief, génération déjà en cours) précèdent l'ouverture du flux et
 * échouent en JSON ordinaire. Un plafond de dépense atteint au moment de l'appel IA est signalé dans le flux
 * par l'événement `error` (statut 402), car le flux est déjà ouvert à ce stade.
 * Avec `maxCostUsd` (devis confirmé à l'écran) : 409 `cost_changed` en JSON, avec le devis à jour, si l'estimation du
 * premier appel dépasse désormais ce montant ; le flux n'est pas ouvert et rien n'est dépensé.
 *
 * Fins possibles du flux :
 * - `done` : article reçu (au moins un mot), ou arrêt demandé (`aborted`) ;
 * - `error` 502 : aucun mot reçu, même après la relance automatique : aucune version, statut revenu à « brouillon »,
 *   coûts déjà enregistrés par le client IA ; `done` n'est JAMAIS émis pour un article vide ;
 * - `error` 413 (`code: "truncated"`) : article incomplet (limite de longueur), texte reçu enregistré en version ;
 * - `error` autre : échec en cours de flux, le texte déjà reçu est conservé (son coût est payé).
 */
export const POST = writingHandler(async (req: NextRequest, ctx: Ctx) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  assertAiConfigured(defaultAiPort);
  await assertAiBudget();
  const { instruction, maxCostUsd } = await readBody(req, bodySchema, { allowEmpty: true });

  const document = await loadBriefedDocument(site.id, docId);
  if (document.status === "GENERATING" && Date.now() - new Date(document.updatedAt).getTime() < GENERATION_STALE_MS) {
    throw new HttpError(409, "Une génération est déjà en cours pour ce document.");
  }
  const profile = await getSiteProfile(site.id);
  const input = articleInput(site, document, profile, instruction);

  // Devis confirmé : l'estimation du premier appel au moment du lancement ne doit pas le dépasser (rien n'est encore dépensé).
  if (maxCostUsd !== undefined) {
    const atLaunch = quoteArticle(input, defaultAiPort.getAiState().model).firstAttemptMaxCostUsd;
    if (atLaunch > maxCostUsd + COST_EPSILON_USD) {
      return json(
        {
          error: `Le coût estimé a changé : ${usdText(atLaunch)} au plus pour le premier appel au lieu de ${usdText(maxCostUsd)} confirmés. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.`,
          code: "cost_changed",
          quote: await quoteView(input),
        },
        409,
      );
    }
  }

  return sseResponse({
    signal: req.signal,
    async run({ emit, signal }) {
      await updateDocument(site.id, document.id, { status: "GENERATING" });
      let settled = false;
      try {
        let outcome: ArticleOutcome;
        try {
          outcome = await streamArticle({ emit, signal }, input, { signal });
        } catch (err) {
          if (err instanceof ArticleStreamError) {
            if (err.partialHtml.trim()) {
              await saveVersion(site.id, document.id, { kind: AI_GENERATION, label: "Génération interrompue par une erreur", title: document.title, content: err.partialHtml });
            }
            throw err.cause;
          }
          throw err;
        }

        // Aucun mot : jamais un succès. Pas de version ; le `finally` remet le statut à « brouillon ».
        if (!outcome.aborted && outcome.empty) throw emptyArticleError(outcome);

        let version = null;
        if (outcome.html.trim()) {
          const incomplete = outcome.truncated && !outcome.aborted;
          const saved = await saveVersion(site.id, document.id, {
            kind: AI_GENERATION,
            label: outcome.aborted ? "Génération interrompue" : incomplete ? INCOMPLETE_LABEL : "Génération IA",
            title: document.title,
            content: outcome.html,
          });
          version = saved.version;
        }
        // Le statut revient à « brouillon » avant l'événement final, pour que le document renvoyé soit à jour.
        const finalDocument = await updateDocument(site.id, document.id, { status: "DRAFT" });
        settled = true;
        if (outcome.truncated && !outcome.aborted) {
          emit({
            type: "error",
            code: "truncated",
            status: ARTICLE_INCOMPLETE_STATUS,
            error:
              "L'article est incomplet : l'IA a atteint sa limite de longueur avant la fin. Le texte reçu est conservé dans l'éditeur et dans l'historique des versions. Pour le terminer, sélectionnez le dernier paragraphe puis « Rédiger la suite », ou régénérez l'article.",
            document: finalDocument,
            version,
            usage: usageOf(outcome),
          });
          return;
        }
        emit({ type: "done", document: finalDocument, version, usage: usageOf(outcome), truncated: outcome.truncated, aborted: outcome.aborted });
      } finally {
        if (!settled) await updateDocument(site.id, document.id, { status: "DRAFT" }).catch(() => undefined);
      }
    },
  });
});

function usageOf(outcome: ArticleOutcome) {
  return { costUsd: outcome.costUsd, inputTokens: outcome.inputTokens, outputTokens: outcome.outputTokens, model: outcome.model, attempts: outcome.attempts };
}

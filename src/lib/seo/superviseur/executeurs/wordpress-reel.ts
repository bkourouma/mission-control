import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { publishDocument } from "@/lib/seo/wordpress/service";
import { assertAiConfigured, defaultAiPort } from "@/lib/seo/writing/ai-port";
import { ArticleStreamError, briefIsUsable, streamArticle } from "@/lib/seo/writing/article";
import { generateBrief } from "@/lib/seo/writing/brief";
import { createDocument, getDocument, saveVersion, updateDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { assertAiBudget, assertSiteActive, loadSite } from "@/lib/seo/writing/route-kit";
import { listActionRuns } from "../journal";
import { documentIdsFromLog, type DraftDocument, type WordPressDraftDeps } from "./wordpress";

/** Câblage réel de l'exécuteur WORDPRESS_DRAFT sur les modules de rédaction et de publication WordPress. Aucun effet de bord au chargement. */

/** Raison du repli quand l'IA a atteint sa limite de longueur avant la fin de l'article (lue par `reasonOf` de l'exécuteur). */
export const INCOMPLETE_ARTICLE_REASON = "la rédaction a renvoyé un article incomplet : limite de longueur atteinte";

const toDraft = (d: { id: string; title: string; content: string }): DraftDocument => ({ id: d.id, title: d.title, content: d.content });

export function defaultWordPressDraftDeps(): WordPressDraftDeps {
  return {
    async hasConnection(siteId) {
      const row = await prisma.seoWordPressConnection.findUnique({ where: { siteId }, select: { id: true } });
      return row !== null;
    },

    async findPreviousDocumentId(rec, site) {
      const runs = await listActionRuns(rec.id);
      for (const run of runs) {
        for (const id of documentIdsFromLog(run.log)) {
          try {
            return toDraft(await getDocument(site.id, id));
          } catch {
            // document supprimé depuis : on essaie le repère suivant
          }
        }
      }
      return null;
    },

    async createDocument(site, input) {
      // La langue du site oriente la rédaction ; absente ou invalide, le moteur de rédaction prend « fr ».
      const full = await prisma.site.findUnique({ where: { id: site.id }, select: { language: true } });
      const lang = full?.language?.trim().toLowerCase();
      const languageCode = lang && /^[a-z]{2,3}(-[a-z]{2,4})?$/.test(lang) ? lang : undefined;
      return toDraft(await createDocument({ id: site.id, domain: site.domain }, { ...input, ...(languageCode ? { languageCode } : {}) }));
    },

    async generateContent(execSite, doc) {
      const site = await loadSite(execSite.id);
      assertSiteActive(site);
      assertAiConfigured(defaultAiPort);
      await assertAiBudget();
      const profile = await getSiteProfile(site.id);
      let document = await getDocument(site.id, doc.id);
      let costUsd = 0;
      let serpCostUsd = 0;
      if (!briefIsUsable(document.brief)) {
        const locationCode = document.locationCode ?? locationCodeForCountry(site.country);
        if (!locationCode) throw new HttpError(400, "le pays du site n'est pas renseigné, impossible de relever les résultats de Google");
        const result = await generateBrief(
          {
            site: { id: site.id, name: site.name, domain: site.domain, country: site.country, language: site.language },
            documentId: document.id,
            keyword: document.keyword,
            locationCode,
            languageCode: document.languageCode,
            profile,
          },
          { ai: defaultAiPort },
        );
        costUsd += result.aiCostUsd;
        serpCostUsd += result.serp.costUsd;
        document = await updateDocument(site.id, document.id, { brief: result.brief });
        await assertAiBudget();
      }
      if (!briefIsUsable(document.brief)) throw new Error("le brief obtenu est vide");

      await updateDocument(site.id, document.id, { status: "GENERATING" });
      try {
        const signal = new AbortController().signal;
        const outcome = await streamArticle(
          { emit: () => undefined, signal },
          { site: { id: site.id, name: site.name, domain: site.domain }, profile, brief: document.brief, keyword: document.keyword, title: document.title, documentId: document.id,
            businessKnowledge: await (await import("../../operations/connaissances")).buildBusinessKnowledgeBlock(site.id) },
          { signal },
        );
        costUsd += outcome.costUsd;
        // Article coupé par la limite de longueur : traité comme un article vide (repli de l'exécuteur, rien n'est envoyé à
        // WordPress). Le texte incomplet n'est pas enregistré dans le document : une exécution suivante l'enverrait tel quel.
        if (outcome.truncated && !outcome.aborted) throw new Error(INCOMPLETE_ARTICLE_REASON);
        return { html: outcome.aborted ? "" : outcome.html, costUsd, serpCostUsd };
      } catch (err) {
        if (err instanceof ArticleStreamError) {
          // Comme la route « generer » : le texte déjà reçu est conservé (le coût est payé), puis on bascule en repli.
          if (err.partialHtml.trim()) {
            await saveVersion(site.id, document.id, { kind: "AI_GENERATION", label: "Génération interrompue par une erreur", title: document.title, content: err.partialHtml }).catch(() => undefined);
          }
          throw err.cause instanceof Error ? err.cause : err;
        }
        throw err;
      } finally {
        await updateDocument(site.id, document.id, { status: "DRAFT" }).catch(() => undefined);
      }
    },

    async saveContent(site, docId, html, title) {
      await saveVersion(site.id, docId, { kind: "AI_GENERATION", label: "Génération IA (recommandation du superviseur)", title, content: html });
      await updateDocument(site.id, docId, { status: "DRAFT" });
    },

    async validate(site, docId) {
      await updateDocument(site.id, docId, { status: "VALIDATED" });
    },

    async publish(siteId, docId, input) {
      const res = await publishDocument(siteId, docId, input);
      return { editUrl: res.editUrl };
    },

    async defaultCategoryId(siteId) {
      const row = await prisma.seoWordPressConnection.findUnique({ where: { siteId }, select: { defaultCategoryId: true } });
      return row?.defaultCategoryId ?? null;
    },
  };
}

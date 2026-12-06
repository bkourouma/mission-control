/**
 * Envois en un clic d'un mot-clé de la recherche vers le suivi des positions ou vers la rédaction (F13).
 * Le suivi réutilise `addSiteKeywords` (plafond de mots-clés suivis, 500 par défaut, rattachement au site, refus d'un site archivé) ;
 * la rédaction crée un brouillon vide (via `createDocument`), sans aucun appel payant.
 */
import { prisma } from "@/lib/db";
import { CodedHttpError } from "./route-helpers";
import { HttpError, notFound } from "@/lib/http";
import { createDocument } from "@/lib/seo/writing/documents";
import { createKeywordBlogRecommendation } from "@/lib/seo/superviseur/collecteurs/blog";
import { MAX_SITE_KEYWORDS, addSiteKeywords, type AddReport } from "@/lib/seo/site-keywords";
import { MAX_ITEMS_PER_REQUEST, normalizeKeyword, type HandoffTarget, type KeywordHandoff } from "./types";

/** Documents de rédaction créés au plus par envoi. */
export const MAX_WRITING_PER_SEND = 20;

export interface TrackingHandoffResult {
  to: "tracking";
  report: AddReport;
  message: string;
}

export interface WritingHandoffResult {
  to: "writing";
  documentId: string;
  created: boolean;
  path: string;
  message: string;
}

export interface SupervisorBlogHandoffResult {
  to: "supervisor_blog";
  recommendationId: string;
  created: boolean;
  path: string;
  message: string;
}

export interface SendKeywordsResult {
  to: HandoffTarget;
  message: string;
  /** Rapport agrégé (envoi vers le suivi). */
  report?: AddReport;
  /** Documents (envoi vers la rédaction), un par mot-clé. */
  documents?: WritingHandoffResult[];
  /** Recommandations de blog (envoi vers le superviseur), une par mot-clé. */
  recommendations?: SupervisorBlogHandoffResult[];
}

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

function trackingMessage(report: AddReport): string {
  const parts: string[] = [];
  if (report.added) parts.push(`${report.added} ${plural(report.added, "mot-clé ajouté", "mots-clés ajoutés")} au suivi`);
  if (report.reactivated) parts.push(`${report.reactivated} ${plural(report.reactivated, "remis en suivi", "remis en suivi")}`);
  if (report.alreadyTracked) parts.push(`${report.alreadyTracked} ${plural(report.alreadyTracked, "déjà suivi", "déjà suivis")}`);
  if (report.overLimit.length) parts.push(`${report.overLimit.length} non ${plural(report.overLimit.length, "ajouté", "ajoutés")} : le plafond de ${MAX_SITE_KEYWORDS} mots-clés suivis est atteint`);
  const refused = report.tooShort + report.invalid.length;
  if (refused) parts.push(`${refused} ${plural(refused, "refusé", "refusés")} (mot-clé trop court ou invalide)`);
  if (!parts.length) return "Aucun mot-clé à ajouter au suivi.";
  const text = parts.join(", ");
  // Lieu de plus pour un mot-clé déjà suivi ailleurs : dit clairement (lieux qui restent suivis, coût d'un lieu de plus).
  const notice = report.notice ? ` ${report.notice}` : "";
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.${notice}`;
}

export async function sendToTracking(siteId: string, handoff: KeywordHandoff & { locationLabel?: string | null }): Promise<TrackingHandoffResult> {
  const report = await addSiteKeywords(siteId, [toTrackingItem(handoff)], { source: "manual" });
  return { to: "tracking", report, message: trackingMessage(report) };
}

function toTrackingItem(handoff: KeywordHandoff & { locationLabel?: string | null }) {
  return {
    query: handoff.keyword,
    locationCode: handoff.locationCode,
    languageCode: handoff.languageCode,
    locationLabel: handoff.locationLabel ?? null,
  };
}

const capitalize = (text: string) => (text ? text.charAt(0).toLocaleUpperCase("fr") + text.slice(1) : text);

/**
 * Crée un brouillon vide avec la fonction du moteur de rédaction (auteur, version initiale et valeurs par défaut
 * identiques à une création depuis l'écran). Un second clic sur le même mot-clé renvoie le brouillon encore intact
 * au lieu d'en créer un autre.
 */
export async function sendToWriting(siteId: string, handoff: KeywordHandoff): Promise<WritingHandoffResult> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (site.archivedAt) {
    throw new CodedHttpError(409, "Ce site est archivé : désarchivez-le pour rédiger un contenu.", "site_archived");
  }
  const keyword = normalizeKeyword(handoff.keyword);
  if (!keyword) throw new HttpError(400, "Le mot-clé est vide.");
  const languageCode = handoff.languageCode.trim().toLowerCase();

  const untouched = await prisma.seoWritingDocument.findFirst({
    where: { siteId: site.id, keyword, locationCode: handoff.locationCode, languageCode, status: "DRAFT", content: "", versions: { none: {} } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const doc =
    untouched ??
    (await createDocument(
      { id: site.id, domain: site.domain },
      { keyword, title: capitalize(keyword), locationCode: handoff.locationCode, languageCode },
    ));
  const created = !untouched;
  return {
    to: "writing",
    documentId: doc.id,
    created,
    path: `/seo/${site.id}/redaction/${doc.id}`,
    message: created ? `Brouillon créé pour « ${keyword} ».` : `Un brouillon vide existe déjà pour « ${keyword} » : le voici.`,
  };
}

/**
 * Crée une recommandation de blog dans le Superviseur SEO à partir du mot-clé.
 */
export async function sendToSupervisorBlog(siteId: string, handoff: KeywordHandoff): Promise<SupervisorBlogHandoffResult> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (site.archivedAt) {
    throw new CodedHttpError(409, "Ce site est archivé : désarchivez-le pour ajouter une tâche de blog.", "site_archived");
  }
  const keyword = normalizeKeyword(handoff.keyword);
  if (!keyword) throw new HttpError(400, "Le mot-clé est vide.");

  let res: Awaited<ReturnType<typeof createKeywordBlogRecommendation>>;
  try {
    res = await createKeywordBlogRecommendation({ siteId: site.id, keyword });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, err instanceof Error ? err.message : "Impossible de créer la tâche de blog pour ce site.");
  }

  const created = res.created || res.reopened;
  return {
    to: "supervisor_blog",
    recommendationId: res.recommendation.id,
    created,
    path: `/seo/superviseur?site=${encodeURIComponent(site.id)}&etape=tout`,
    message: created
      ? `Tâche de blog créée dans le superviseur pour « ${keyword} ».`
      : `Une tâche de blog existe déjà dans le superviseur pour « ${keyword} ».`,
  };
}

export async function sendKeywords(siteId: string, to: HandoffTarget, items: KeywordHandoff[]): Promise<SendKeywordsResult> {
  if (items.length === 0) throw new HttpError(400, "Indiquez au moins un mot-clé à envoyer.");
  if (items.length > MAX_ITEMS_PER_REQUEST) throw new HttpError(400, `Au plus ${MAX_ITEMS_PER_REQUEST} mots-clés peuvent être envoyés à la fois.`);

  if (to === "tracking") {
    const report = await addSiteKeywords(siteId, items.map(toTrackingItem), { source: "manual" });
    return { to, report, message: trackingMessage(report) };
  }

  if (to === "supervisor_blog") {
    if (items.length > MAX_WRITING_PER_SEND) {
      throw new HttpError(400, `Vous pouvez envoyer au plus ${MAX_WRITING_PER_SEND} mots-clés à la fois vers le blog du superviseur.`);
    }
    const recommendations: SupervisorBlogHandoffResult[] = [];
    for (const item of items) recommendations.push(await sendToSupervisorBlog(siteId, item));
    const created = recommendations.filter((r) => r.created).length;
    const reused = recommendations.length - created;
    const parts = [`${created} ${plural(created, "tâche de blog créée", "tâches de blog créées")}`];
    if (reused) parts.push(`${reused} ${plural(reused, "tâche déjà existante", "tâches déjà existantes")}`);
    return { to, recommendations, message: `${parts.join(", ")}.` };
  }

  if (items.length > MAX_WRITING_PER_SEND) {
    throw new HttpError(400, `Vous pouvez envoyer au plus ${MAX_WRITING_PER_SEND} mots-clés à la fois vers la rédaction.`);
  }
  const documents: WritingHandoffResult[] = [];
  for (const item of items) documents.push(await sendToWriting(siteId, item));
  const created = documents.filter((d) => d.created).length;
  const reused = documents.length - created;
  const parts = [`${created} ${plural(created, "brouillon créé", "brouillons créés")}`];
  if (reused) parts.push(`${reused} ${plural(reused, "brouillon déjà existant", "brouillons déjà existants")}`);
  return { to, documents, message: `${parts.join(", ")}.` };
}

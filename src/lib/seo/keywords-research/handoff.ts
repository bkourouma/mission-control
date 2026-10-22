/**
 * Envois en un clic d'un mot-clé de la recherche vers le suivi des positions ou vers la rédaction (F13).
 * Le suivi réutilise `addSiteKeywords` (plafond de 500 mots-clés suivis, rattachement au site, refus d'un site archivé) ;
 * la rédaction crée un brouillon vide, sans aucun appel payant.
 */
import { prisma } from "@/lib/db";
import { CodedHttpError } from "./route-helpers";
import { HttpError, notFound } from "@/lib/http";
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

export interface SendKeywordsResult {
  to: HandoffTarget;
  message: string;
  /** Rapport agrégé (envoi vers le suivi). */
  report?: AddReport;
  /** Documents (envoi vers la rédaction), un par mot-clé. */
  documents?: WritingHandoffResult[];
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
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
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
 * Écriture directe en attendant la fonction du moteur de rédaction ; à remplacer par elle quand elle existe.
 * Crée un brouillon vide (format du modèle SeoWritingDocument). Un second clic sur le même mot-clé renvoie le brouillon
 * encore intact au lieu d'en créer un autre.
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
    (await prisma.seoWritingDocument.create({
      data: {
        siteId: site.id,
        siteDomain: site.domain,
        keyword,
        locationCode: handoff.locationCode,
        languageCode,
        title: capitalize(keyword),
        type: "ARTICLE",
        status: "DRAFT",
        author: "vous",
        brief: "{}",
        content: "",
        sourceUrl: null,
      },
      select: { id: true },
    }));
  const created = !untouched;
  return {
    to: "writing",
    documentId: doc.id,
    created,
    path: `/seo/${site.id}/redaction/${doc.id}`,
    message: created ? `Brouillon créé pour « ${keyword} ».` : `Un brouillon vide existe déjà pour « ${keyword} » : le voici.`,
  };
}

export async function sendKeywords(siteId: string, to: HandoffTarget, items: KeywordHandoff[]): Promise<SendKeywordsResult> {
  if (items.length === 0) throw new HttpError(400, "Indiquez au moins un mot-clé à envoyer.");
  if (items.length > MAX_ITEMS_PER_REQUEST) throw new HttpError(400, `Au plus ${MAX_ITEMS_PER_REQUEST} mots-clés peuvent être envoyés à la fois.`);

  if (to === "tracking") {
    const report = await addSiteKeywords(siteId, items.map(toTrackingItem), { source: "manual" });
    return { to, report, message: trackingMessage(report) };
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

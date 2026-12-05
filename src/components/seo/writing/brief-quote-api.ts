/** Lecture du devis du brief (`GET …/documents/{id}/brief/devis`) depuis l'écran. Aucune dépense côté serveur. */
import { ApiError, api } from "@/lib/api-client";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";

const NETWORK_ERROR = "Le serveur est injoignable : vérifiez la connexion puis réessayez.";
const UNREADABLE = "Le devis du brief est illisible : réessayez dans un instant.";

function isQuote(value: unknown): value is BriefQuoteView {
  if (!value || typeof value !== "object") return false;
  const q = value as Partial<BriefQuoteView>;
  return (
    typeof q.totalUsd === "number" &&
    Number.isFinite(q.totalUsd) &&
    !!q.serp &&
    typeof q.serp.usd === "number" &&
    !!q.ai &&
    typeof q.ai.usd === "number" &&
    (q.block === null || (typeof q.block === "object" && typeof q.block?.message === "string"))
  );
}

/** Adresse du devis du brief d'un document. */
export function briefQuoteUrl(siteId: string, documentId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/redaction/documents/${encodeURIComponent(documentId)}/brief/devis`;
}

export async function fetchBriefQuote(siteId: string, documentId: string, signal?: AbortSignal): Promise<BriefQuoteView> {
  let body: unknown;
  try {
    body = await api<unknown>(briefQuoteUrl(siteId, documentId), { signal });
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError(0, NETWORK_ERROR);
    throw error;
  }
  const quote = body && typeof body === "object" ? (body as { quote?: unknown }).quote : undefined;
  if (!isQuote(quote)) throw new ApiError(502, UNREADABLE);
  return quote;
}

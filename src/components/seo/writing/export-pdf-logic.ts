/**
 * Export « Rapport d'originalité (PDF) » du menu d'export (logique pure, sans React) :
 * adresse, état de l'entrée selon le dernier relevé, nom de fichier sûr, messages d'erreur et téléchargement.
 */
export const PDF_ENTRY_LABEL = "Rapport d'originalité (PDF)";
export const PDF_BUSY_MESSAGE = "Préparation du PDF…";
export const PDF_NO_RUN_REASON = "Disponible après une analyse d'originalité du texte.";
export const PDF_LOADING_REASON = "Recherche du dernier relevé d'originalité…";
export const PDF_STALE_NOTICE = "Le texte a changé depuis le dernier relevé : le PDF reflétera l'ancien relevé.";

const NO_RUN_ERROR = "Aucun relevé d'originalité pour ce texte : lancez d'abord l'analyse dans l'onglet Originalité.";
const UNAVAILABLE_ERROR = "La production du PDF n'est pas disponible sur ce serveur.";
const SESSION_ERROR = "Votre session a expiré : reconnectez-vous puis réessayez.";
const GENERIC_ERROR = "Le rapport PDF n'a pas pu être produit. Réessayez dans un instant.";
const FALLBACK_FILE_NAME = "rapport-originalite.pdf";

export function originalityPdfUrl(siteId: string, documentId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/redaction/documents/${encodeURIComponent(documentId)}/originalite/rapport-pdf`;
}

/** Ce que le menu sait du dernier relevé : inconnu (chargement, API absente ou en erreur), aucun, ou présent (périmé ou non). */
export type PdfRunInfo = { known: false } | { known: true; hasRun: boolean; stale: boolean };

export interface PdfEntryState {
  /** Vrai : le clic ne fait rien (`aria-disabled`). */
  disabled: boolean;
  /** Raison visible quand l'entrée est inactive. */
  reason: string | null;
  /** Avis visible quand l'entrée reste utilisable mais que le relevé est périmé. */
  notice: string | null;
  /** Vrai tant que l'on ne sait pas s'il existe un relevé et que l'on attend la réponse. */
  loading: boolean;
}

/**
 * État de l'entrée. `loading` : attente de la réponse de l'API d'originalité (entrée inactive le temps de la vérification).
 * Sans API d'originalité (`hasApi` faux) ou si la lecture a échoué, l'entrée reste utilisable : le serveur répond 404 s'il n'y a pas de relevé.
 */
export function pdfEntryState(info: PdfRunInfo | "loading", hasApi: boolean): PdfEntryState {
  if (info === "loading" && hasApi) return { disabled: true, reason: PDF_LOADING_REASON, notice: null, loading: true };
  if (info === "loading" || !info.known) return { disabled: false, reason: null, notice: null, loading: false };
  if (!info.hasRun) return { disabled: true, reason: PDF_NO_RUN_REASON, notice: null, loading: false };
  return { disabled: false, reason: null, notice: info.stale ? PDF_STALE_NOTICE : null, loading: false };
}

/** Message français selon le statut HTTP et le code applicatif. */
export function pdfErrorMessage(status: number, code?: string | null): string {
  if (status === 404) return NO_RUN_ERROR;
  if (status === 503 || code === "pdf_unavailable") return UNAVAILABLE_ERROR;
  if (status === 401) return SESSION_ERROR;
  return GENERIC_ERROR;
}

export { GENERIC_ERROR as PDF_GENERIC_ERROR };

/** Nom de fichier sûr (lettres, chiffres, tirets, points ; extension .pdf imposée) tiré de Content-Disposition, sinon un nom de repli. */
export function pdfFileName(disposition: string | null | undefined): string {
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition ?? "");
  let raw = match?.[1] ?? "";
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Nom non encodé : conservé tel quel.
  }
  const stem = raw
    .replace(/\.pdf$/i, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return stem ? `${stem}.pdf` : FALLBACK_FILE_NAME;
}

export class PdfDownloadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "PdfDownloadError";
  }
}

/** Récupère le PDF (GET). Lève `PdfDownloadError` avec un message français. */
export async function fetchOriginalityPdf(
  siteId: string,
  documentId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ blob: Blob; fileName: string }> {
  let res: Response;
  try {
    res = await fetchImpl(originalityPdfUrl(siteId, documentId), { cache: "no-store" });
  } catch {
    throw new PdfDownloadError("Le serveur est injoignable. Vérifiez votre connexion puis réessayez.", 0);
  }
  if (!res.ok) {
    let code: string | null = null;
    try {
      const body = (await res.json()) as { code?: unknown };
      if (typeof body.code === "string") code = body.code;
    } catch {
      // Corps illisible : le statut suffit.
    }
    throw new PdfDownloadError(pdfErrorMessage(res.status, code), res.status);
  }
  return { blob: await res.blob(), fileName: pdfFileName(res.headers.get("content-disposition")) };
}

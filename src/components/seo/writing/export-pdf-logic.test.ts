import { describe, expect, it, vi } from "vitest";
import {
  PDF_NO_RUN_REASON,
  PDF_STALE_NOTICE,
  PdfDownloadError,
  fetchOriginalityPdf,
  originalityPdfUrl,
  pdfEntryState,
  pdfErrorMessage,
  pdfFileName,
} from "./export-pdf-logic";

describe("pdfEntryState", () => {
  it("désactivée sans relevé, avec raison visible", () => {
    const s = pdfEntryState({ known: true, hasRun: false, stale: false }, true);
    expect(s).toMatchObject({ disabled: true, reason: PDF_NO_RUN_REASON, notice: null });
  });
  it("utilisable avec un relevé à jour", () => {
    expect(pdfEntryState({ known: true, hasRun: true, stale: false }, true)).toMatchObject({ disabled: false, reason: null, notice: null });
  });
  it("relevé périmé : utilisable mais avec avis", () => {
    expect(pdfEntryState({ known: true, hasRun: true, stale: true }, true)).toMatchObject({ disabled: false, notice: PDF_STALE_NOTICE });
    expect(PDF_STALE_NOTICE).toBe("Le texte a changé depuis le dernier relevé : le PDF reflétera l'ancien relevé.");
  });
  it("chargement : inactive ; sans API ou lecture en erreur : utilisable", () => {
    expect(pdfEntryState("loading", true)).toMatchObject({ disabled: true, loading: true });
    expect(pdfEntryState("loading", false)).toMatchObject({ disabled: false });
    expect(pdfEntryState({ known: false }, true)).toMatchObject({ disabled: false });
  });
});

describe("messages et noms", () => {
  it("messages selon le statut", () => {
    expect(pdfErrorMessage(404)).toMatch(/^Aucun relevé d'originalité/);
    expect(pdfErrorMessage(503, "pdf_unavailable")).toBe("La production du PDF n'est pas disponible sur ce serveur.");
    expect(pdfErrorMessage(500, "pdf_unavailable")).toBe("La production du PDF n'est pas disponible sur ce serveur.");
    expect(pdfErrorMessage(500)).toMatch(/n'a pas pu être produit/);
  });
  it("nom de fichier sûr", () => {
    expect(pdfFileName(`attachment; filename="rapport-originalite-guide-2026-10-25.pdf"`)).toBe("rapport-originalite-guide-2026-10-25.pdf");
    expect(pdfFileName(`attachment; filename="../../x/..\\y<z>.pdf"`)).toBe("x-y-z.pdf");
    expect(pdfFileName(null)).toBe("rapport-originalite.pdf");
    expect(pdfFileName("attachment")).toBe("rapport-originalite.pdf");
  });
  it("adresse encodée", () => {
    expect(originalityPdfUrl("s 1", "d/2")).toBe("/api/seo/s%201/redaction/documents/d%2F2/originalite/rapport-pdf");
  });
});

describe("fetchOriginalityPdf", () => {
  it("renvoie le blob et le nom", async () => {
    const f = vi.fn(async () => new Response("%PDF", { status: 200, headers: { "content-disposition": 'attachment; filename="r.pdf"' } }));
    const out = await fetchOriginalityPdf("s", "d", f as unknown as typeof fetch);
    expect(out.fileName).toBe("r.pdf");
    expect(await out.blob.text()).toBe("%PDF");
    expect(f).toHaveBeenCalledWith("/api/seo/s/redaction/documents/d/originalite/rapport-pdf", expect.objectContaining({ cache: "no-store" }));
  });
  it("erreurs HTTP et réseau en français", async () => {
    const mk = (status: number, body: unknown) => (async () => Response.json(body, { status })) as unknown as typeof fetch;
    await expect(fetchOriginalityPdf("s", "d", mk(404, { error: "x" }))).rejects.toThrow(/Aucun relevé/);
    await expect(fetchOriginalityPdf("s", "d", mk(503, { error: "x", code: "pdf_unavailable" }))).rejects.toThrow(/pas disponible sur ce serveur/);
    await expect(fetchOriginalityPdf("s", "d", mk(500, { error: "x" }))).rejects.toBeInstanceOf(PdfDownloadError);
    await expect(fetchOriginalityPdf("s", "d", (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch)).rejects.toThrow(/n'a pas pu être produit/);
    await expect(fetchOriginalityPdf("s", "d", (async () => { throw new TypeError("fail"); }) as unknown as typeof fetch)).rejects.toThrow(/injoignable/);
  });
});

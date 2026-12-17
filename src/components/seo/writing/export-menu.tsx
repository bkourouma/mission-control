"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ExportFormat, WritingApi } from "./api-types";
import { EXPORT_FORMAT_LABELS, exportErrorMessage, safeFileName, triggerDownload } from "./export-logic";
import {
  PDF_BUSY_MESSAGE,
  PDF_ENTRY_LABEL,
  PDF_GENERIC_ERROR,
  PdfDownloadError,
  fetchOriginalityPdf,
  pdfEntryState,
  type PdfRunInfo,
} from "./export-pdf-logic";
import { isAbortError } from "./service-error";
import { WordPressPublish } from "../wordpress/wordpress-publish";
import type { OriginalityApi } from "./originality/overview";
import { PublicationWarningView, useOriginalityWarning } from "./originality/publication-warning-view";

export interface ExportMenuProps {
  api: WritingApi;
  documentId: string;
  disabled?: boolean;
  className?: string;
  /** Site du document : sans lui, l'envoi vers WordPress n'est pas proposé. */
  siteId?: string;
  /** Vrai : l'éditeur a des modifications non enregistrées (l'envoi WordPress reprendrait la dernière version enregistrée). */
  unsaved?: boolean;
  /** Accès à l'originalité : si fourni, un avertissement non bloquant s'affiche sous 60/100. */
  originalityApi?: Pick<OriginalityApi, "getOriginality">;
  /** Change quand l'originalité a pu changer (analyse, enregistrement) : recharge l'avertissement. */
  originalityRefreshKey?: unknown;
}

const FORMATS: readonly ExportFormat[] = ["docx", "pdf", "md", "html"];

/** Boutons d'export du document (Word, HTML) : télécharge le fichier renvoyé par l'accès aux données. */
export function ExportMenu({ api, documentId, disabled, className, siteId, unsaved = false, originalityApi, originalityRefreshKey }: ExportMenuProps) {
  const warning = useOriginalityWarning(originalityApi, documentId, originalityRefreshKey);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [runInfo, setRunInfo] = useState<PdfRunInfo | "loading">("loading");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Le relevé d'originalité (présent ? périmé ?) conditionne l'entrée PDF ; toute erreur de lecture la laisse utilisable.
  useEffect(() => {
    if (!originalityApi) return;
    let live = true;
    originalityApi
      .getOriginality(documentId)
      .then((overview) => {
        if (live) setRunInfo({ known: true, hasRun: overview.latest !== null, stale: overview.latest?.stale === true });
      })
      .catch(() => {
        if (live) setRunInfo({ known: false });
      });
    return () => {
      live = false;
    };
  }, [originalityApi, documentId, originalityRefreshKey]);

  const pdfState = pdfEntryState(runInfo, Boolean(originalityApi));
  const pdfReasonId = `pdf-reason-${documentId}`;

  const runPdf = async () => {
    if (!siteId || busy || pdfBusy || pdfState.disabled) return;
    setPdfBusy(true);
    setError(null);
    try {
      const file = await fetchOriginalityPdf(siteId, documentId);
      triggerDownload(file.blob, file.fileName);
    } catch (e: unknown) {
      if (mounted.current) setError(e instanceof PdfDownloadError ? e.message : PDF_GENERIC_ERROR);
    } finally {
      if (mounted.current) setPdfBusy(false);
    }
  };

  const run = async (format: ExportFormat) => {
    if (busy) return;
    setBusy(format);
    setError(null);
    try {
      const file = await api.exportDocument(documentId, format);
      triggerDownload(file.blob, safeFileName(file.fileName, format));
    } catch (e: unknown) {
      if (mounted.current && !isAbortError(e)) setError(exportErrorMessage(e, format));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className={cn("min-w-0 max-w-full space-y-2", className)}>
      <div role="group" aria-label="Exporter le document" className="flex min-w-0 flex-wrap gap-2">
        {FORMATS.map((format) => (
          <Button key={format} type="button" variant="outline" disabled={disabled || busy !== null || pdfBusy} onClick={() => run(format)}>
            {busy === format ? <Loader2 className="animate-spin" aria-hidden /> : format === "docx" || format === "pdf" ? <FileText aria-hidden /> : <Download aria-hidden />}
            {EXPORT_FORMAT_LABELS[format]}
          </Button>
        ))}
        {siteId && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || busy !== null || pdfBusy}
            aria-disabled={pdfState.disabled || undefined}
            aria-describedby={pdfState.reason || pdfState.notice ? pdfReasonId : undefined}
            className={cn(pdfState.disabled && "cursor-not-allowed opacity-60")}
            onClick={runPdf}
          >
            {pdfBusy ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />}
            {PDF_ENTRY_LABEL}
          </Button>
        )}
      </div>
      {siteId && (pdfState.reason || pdfState.notice) && (
        <p id={pdfReasonId} className="text-xs text-muted-foreground">
          {pdfState.reason ?? pdfState.notice}
        </p>
      )}
      <div role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
        {busy ? "Préparation du fichier…" : pdfBusy ? PDF_BUSY_MESSAGE : null}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {warning && <PublicationWarningView warning={warning} />}
      {siteId && (
        <WordPressPublish
          siteId={siteId}
          documentId={documentId}
          refreshKey={disabled}
          unsaved={unsaved}
          busy={Boolean(disabled) && !unsaved}
          notice={warning ? <PublicationWarningView warning={warning} /> : undefined}
        />
      )}
    </div>
  );
}

"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, FileText, Loader2 } from "lucide-react";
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
  /** Action rangée dans le volet « Exporter », avant les formats (ouverture du Markdown). */
  extraAction?: ReactNode;
}

const FORMATS: readonly ExportFormat[] = ["docx", "pdf", "md", "html"];

/**
 * Bouton « Exporter » et son volet (Word, PDF, Markdown, HTML, rapport d'originalité) : télécharge le fichier renvoyé par
 * l'accès aux données. La racine est en `display: contents` : le bouton s'aligne dans la barre du parent (flex-wrap),
 * le volet, les états, les avertissements et WordPress passent à la ligne.
 */
export function ExportMenu({ api, documentId, disabled, className, siteId, unsaved = false, originalityApi, originalityRefreshKey, extraAction }: ExportMenuProps) {
  const warning = useOriginalityWarning(originalityApi, documentId, originalityRefreshKey);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [runInfo, setRunInfo] = useState<PdfRunInfo | "loading">("loading");
  const mounted = useRef(true);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);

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
    <div className={cn("contents", className)}>
      <Button ref={triggerRef} type="button" variant="outline" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        {busy || pdfBusy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
        Exporter
        <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </Button>
      <div
        id={panelId}
        hidden={!open}
        className="min-w-0 basis-full"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setOpen(false);
          triggerRef.current?.focus();
        }}
      >
        <div className="space-y-2 rounded-lg border border-border bg-card p-2">
          <div role="group" aria-label="Exporter le document" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
            {extraAction}
            {FORMATS.map((format) => (
              <Button key={format} type="button" variant="outline" className="justify-start" disabled={disabled || busy !== null || pdfBusy} onClick={() => run(format)}>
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
                className={cn("justify-start", pdfState.disabled && "cursor-not-allowed opacity-60")}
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
        </div>
      </div>
      <div role="status" aria-live="polite" className={cn(busy || pdfBusy ? "basis-full text-xs text-muted-foreground" : "sr-only")}>
        {busy ? "Préparation du fichier…" : pdfBusy ? PDF_BUSY_MESSAGE : null}
      </div>
      {error && (
        <p role="alert" className="basis-full text-sm text-destructive">
          {error}
        </p>
      )}
      {warning && <PublicationWarningView warning={warning} className="basis-full" />}
      {siteId && (
        <WordPressPublish
          siteId={siteId}
          documentId={documentId}
          refreshKey={disabled}
          unsaved={unsaved}
          busy={Boolean(disabled) && !unsaved}
          notice={warning ? <PublicationWarningView warning={warning} /> : undefined}
          className="basis-full"
        />
      )}
    </div>
  );
}

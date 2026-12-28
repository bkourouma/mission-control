"use client";

import { Download, Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEFAULT_EXPORT_COLUMNS, KEYWORD_EXPORT_COLUMNS, type KeywordExportColumn } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import type { KeywordsApi } from "./api-types";
import {
  EXPORT_FORMAT_LABELS,
  buildExportRequest,
  defaultScope,
  effectiveScope,
  exportSummary,
  fallbackFileName,
  toggleColumn,
  type ExportFormat,
  type ExportScope,
  type IdeasExportBase,
} from "./ideas-actions-logic";
import { masked, plainMessage } from "@/components/seo/ai-visibility/masked-message";

/** Déclenche le téléchargement d'un fichier dans le navigateur (lien temporaire, adresse libérée aussitôt après). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Libération différée : certains navigateurs lisent l'adresse après le clic.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

const todayIso = (): string => new Date().toISOString().slice(0, 10);

const fr = (n: number): string => new Intl.NumberFormat("fr-FR").format(n);

/** Contenu du dialogue, sans état propre ni portail : tout vient des propriétés (facile à rendre et à tester). */
export interface ExportFormProps {
  format: ExportFormat;
  scope: ExportScope;
  columns: readonly KeywordExportColumn[];
  selectedCount: number;
  filteredCount: number;
  busy: boolean;
  error: string | null;
  done: string | null;
  onFormatChange: (format: ExportFormat) => void;
  onScopeChange: (scope: ExportScope) => void;
  onColumnChange: (id: KeywordExportColumn, checked: boolean) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function ExportForm(props: ExportFormProps) {
  const { format, columns, selectedCount, filteredCount, busy } = props;
  const uid = useId();
  const scope = effectiveScope(props.scope, selectedCount);
  const nothing = scope === "selection" ? selectedCount === 0 : filteredCount === 0;
  const summary = exportSummary({ format, scope, selectedCount, filteredCount, columnCount: columns.length });

  const option = (checked: boolean, disabled: boolean) =>
    cn(
      "flex min-h-8 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm pointer-coarse:min-h-10",
      checked ? "border-primary bg-primary/10 font-medium" : "border-border",
      disabled && "cursor-not-allowed opacity-50",
    );

  return (
    <form
      className="min-w-0 space-y-4"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && !nothing) props.onSubmit();
      }}
    >
      <fieldset className="min-w-0 space-y-2" disabled={busy}>
        <legend className="mb-1 text-sm font-medium">Format</legend>
        <div className="flex flex-wrap gap-2">
          {(["csv", "xlsx"] as const).map((value) => (
            <label key={value} className={option(format === value, false)}>
              <input
                type="radio"
                name={`${uid}-format`}
                value={value}
                checked={format === value}
                onChange={() => props.onFormatChange(value)}
                className="size-4 accent-primary"
              />
              {EXPORT_FORMAT_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0 space-y-2" disabled={busy}>
        <legend className="mb-1 text-sm font-medium">Quoi exporter</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={option(scope === "selection", selectedCount === 0)}>
            <input
              type="radio"
              name={`${uid}-scope`}
              value="selection"
              checked={scope === "selection"}
              disabled={selectedCount === 0}
              onChange={() => props.onScopeChange("selection")}
              className="size-4 accent-primary"
            />
            La sélection ({fr(selectedCount)})
          </label>
          <label className={option(scope === "filtered", false)}>
            <input
              type="radio"
              name={`${uid}-scope`}
              value="filtered"
              checked={scope === "filtered"}
              onChange={() => props.onScopeChange("filtered")}
              className="size-4 accent-primary"
            />
            Tous les résultats filtrés ({fr(filteredCount)})
          </label>
        </div>
        {selectedCount === 0 && <p className="text-xs text-muted-foreground">Aucune ligne n’est cochée : seuls les résultats filtrés peuvent être exportés.</p>}
      </fieldset>

      <fieldset className="min-w-0 space-y-2" disabled={busy}>
        <legend className="mb-1 text-sm font-medium">Colonnes ({columns.length})</legend>
        <div className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
          {KEYWORD_EXPORT_COLUMNS.map((column) => {
            const checked = columns.includes(column.id);
            const onlyOne = checked && columns.length === 1;
            return (
              <label key={column.id} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-10">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={onlyOne}
                  onChange={(event) => props.onColumnChange(column.id, event.target.checked)}
                  className="size-4 shrink-0 accent-primary"
                />
                <span className="min-w-0">{column.label}</span>
              </label>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Au moins une colonne doit rester cochée.</p>
      </fieldset>

      <p className="text-xs text-muted-foreground">
        Les cellules qui commencent par = + - @ sont neutralisées pour éviter l’exécution de formules dans Excel.
      </p>

      <p className="text-sm tabular-nums text-muted-foreground">{summary}</p>

      {props.error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {props.error}
        </p>
      )}
      {props.done && (
        <p role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
          <span aria-hidden>✓ </span>
          {props.done}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
          {props.done ? "Fermer" : "Annuler"}
        </Button>
        <Button type="submit" disabled={busy || nothing}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
          {busy ? "Préparation du fichier…" : "Télécharger"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Dialogue « Exporter » : format, portée (sélection ou résultats filtrés) et colonnes, puis téléchargement du fichier
 * renvoyé par l’accès aux données. Les erreurs du serveur s’affichent telles quelles dans le dialogue.
 */
function ExportDialogOpen({
  api,
  source,
  selectedKeywords,
  filteredCount,
  onClose,
}: {
  api: KeywordsApi;
  source: IdeasExportBase;
  selectedKeywords: readonly string[];
  filteredCount: number;
  onClose: () => void;
}) {
  const selectedCount = selectedKeywords.length;
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [scope, setScope] = useState<ExportScope>(() => defaultScope(selectedCount));
  const [columns, setColumns] = useState<KeywordExportColumn[]>([...DEFAULT_EXPORT_COLUMNS]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setDone(null);
    const built = buildExportRequest({ format, columns, scope: effectiveScope(scope, selectedCount), source, selectedKeywords, filteredCount });
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    try {
      const file = await api.exportKeywords(built.request);
      const name = file.fileName.trim() || fallbackFileName(format, source.seed, todayIso());
      downloadBlob(file.blob, name);
      setDone(`Fichier « ${name} » téléchargé.${file.truncated ? " Il a été limité à 50 000 lignes : affinez les filtres pour obtenir le reste." : ""}`);
    } catch (e) {
      if (!isAbortError(e)) {
        const message = e instanceof Error ? e.message.trim() : "";
        setError(message && !/^Erreur \d{3}$/.test(message) ? (plainMessage(message) ?? message) : masked(e, "L’export a échoué. Réessayez dans un instant."));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Exporter les mots-clés</DialogTitle>
          <DialogDescription>Téléchargez les mots-clés avec les colonnes de votre choix.</DialogDescription>
        </DialogHeader>
        <ExportForm
          format={format}
          scope={scope}
          columns={columns}
          selectedCount={selectedCount}
          filteredCount={filteredCount}
          busy={busy}
          error={error}
          done={done}
          onFormatChange={setFormat}
          onScopeChange={setScope}
          onColumnChange={(id, checked) => setColumns((current) => toggleColumn(current, id, checked))}
          onSubmit={() => void submit()}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Dialogue « Exporter » : monté seulement à l'ouverture, donc remis à zéro (portée selon la sélection du moment). */
export function ExportDialog(props: {
  api: KeywordsApi;
  source: IdeasExportBase;
  selectedKeywords: readonly string[];
  filteredCount: number;
  open: boolean;
  onClose: () => void;
}) {
  const { open, ...rest } = props;
  return open ? <ExportDialogOpen {...rest} /> : null;
}

"use client";

import { Download, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { buildExportRequest, runExport, type ExplorerView } from "./explorer-logic";

const NOTE_TRONQUE = "L'export est limité aux premières lignes (50 000 au plus) : affinez le filtre pour obtenir le reste.";

/** Déclenche le téléchargement d'un blob par un lien temporaire. */
function telecharger(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Bouton « Exporter en CSV » : interroge la route d'export (GET, ou POST si l'adresse serait trop longue), puis télécharge le fichier.
 * L'export contient le filtre, les colonnes et le tri affichés. Toute erreur s'affiche en français près du bouton.
 */
export function ExportButton({ siteId, auditId, view, disabled }: { siteId: string; auditId: string; view: ExplorerView; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const running = useRef(false);

  async function onClick() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    const result = await runExport(buildExportRequest(siteId, auditId, view));
    if (result.ok) {
      telecharger(result.blob, result.filename);
      setNote(result.truncated ? `Fichier CSV téléchargé. ${NOTE_TRONQUE}` : "Fichier CSV téléchargé.");
    } else {
      setError(result.message);
    }
    running.current = false;
    setBusy(false);
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <Button type="button" variant="outline" className="pointer-coarse:min-h-10" onClick={onClick} disabled={disabled || busy} aria-busy={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}
        {busy ? "Export en cours…" : "Exporter en CSV"}
      </Button>
      {error ? (
        <p role="alert" className="max-w-xs text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {note ? (
        <p role="status" className="max-w-xs text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}

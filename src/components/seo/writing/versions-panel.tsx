"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { History, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { htmlToText, type WritingDocumentDto, type WritingVersionDto, type WritingVersionSummary } from "@/lib/seo/writing/types";
import type { WritingApi } from "./api-types";
import { isAbortError } from "./service-error";
import {
  ORIGINAL_VERSION_NOTE,
  RESTORE_CONFIRMATION,
  formatVersionDate,
  maxVersionsNote,
  originalVersionId,
  relativeTimeLabel,
  truncatePreview,
  versionKindLabel,
  versionTitle,
  versionsErrorMessage,
  versionsListReducer,
  wordCountLabel,
  type VersionsListState,
} from "./versions-logic";

export interface VersionsPanelProps {
  api: WritingApi;
  documentId: string;
  /** Change à chaque nouvelle version créée ailleurs dans l'écran : la liste est rechargée. */
  refreshKey: number;
  onRestored: (document: WritingDocumentDto) => void;
  className?: string;
}

type PreviewState =
  | { phase: "idle" }
  | { phase: "loading"; id: string }
  | { phase: "ready"; version: WritingVersionDto }
  | { phase: "error"; id: string; message: string };

const INITIAL_LIST: VersionsListState = { phase: "loading" };

/** Panneau de l'historique : liste des versions, aperçu en texte brut et restauration avec confirmation. */
export function VersionsPanel({ api, documentId, refreshKey, onRestored, className }: VersionsPanelProps) {
  const [list, dispatch] = useReducer(versionsListReducer, INITIAL_LIST);
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ phase: "idle" });
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Chargement de la liste : annulé si le composant est démonté ou si la clé change pendant le chargement.
  useEffect(() => {
    let cancelled = false;
    dispatch({ type: "start" });
    api
      .listVersions(documentId)
      .then((versions) => {
        if (!cancelled) dispatch({ type: "loaded", versions });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) {
          dispatch({ type: "failed", message: versionsErrorMessage(error, "Impossible de charger l'historique des versions.") });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, documentId, refreshKey, retry]);

  const versions: WritingVersionSummary[] = list.phase === "ready" ? list.versions : [];
  // Une sélection qui n'existe plus dans la liste est ignorée.
  const activeId = selectedId !== null && versions.some((v) => v.id === selectedId) ? selectedId : null;
  const originalId = originalVersionId(versions);

  // Aperçu de la version choisie.
  useEffect(() => {
    if (activeId === null) return;
    let cancelled = false;
    api
      .getVersion(documentId, activeId)
      .then((version) => {
        if (!cancelled) setPreview({ phase: "ready", version });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) {
          setPreview({ phase: "error", id: activeId, message: versionsErrorMessage(error, "Impossible de charger cette version.") });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, documentId, activeId]);

  const select = (id: string) => {
    if (id === activeId) return;
    setSelectedId(id);
    setPreview({ phase: "loading", id });
    setConfirming(false);
    setRestoreError(null);
  };

  const restore = async () => {
    if (activeId === null || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      const document = await api.restoreVersion(documentId, activeId);
      if (!mounted.current) return;
      setConfirming(false);
      onRestored(document);
    } catch (error: unknown) {
      if (mounted.current && !isAbortError(error)) {
        setRestoreError(versionsErrorMessage(error, "La restauration a échoué. Votre texte actuel n'a pas été modifié."));
      }
    } finally {
      if (mounted.current) setRestoring(false);
    }
  };

  const shownPreview = preview.phase === "idle" || activeId === null ? { phase: "idle" as const } : preview;
  const previewMatches =
    shownPreview.phase === "ready" ? shownPreview.version.id === activeId : shownPreview.phase === "idle" ? true : shownPreview.id === activeId;

  return (
    <section aria-label="Historique des versions" className={cn("min-w-0 max-w-full space-y-3", className)}>
      <div role="status" aria-live="polite">
        {list.phase === "loading" && (
          <p className="flex items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Chargement des versions…
          </p>
        )}
      </div>

      {list.phase === "error" && (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p>{list.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>
            <RotateCcw aria-hidden />
            Réessayer
          </Button>
        </div>
      )}

      {list.phase === "ready" && versions.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          <History className="mr-1.5 inline size-4 align-text-bottom" aria-hidden />
          Aucune version pour l&apos;instant. Une version est conservée à chaque enregistrement, génération ou commande IA.
        </p>
      )}

      {list.phase === "ready" && versions.length > 0 && (
        <>
          <ul className="space-y-1.5" aria-label="Versions, de la plus récente à la plus ancienne">
            {versions.map((version) => {
              const selected = version.id === activeId;
              return (
                <li key={version.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => select(version.id)}
                    className={cn(
                      "block w-full min-w-0 rounded-lg border px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10",
                      selected ? "border-primary bg-primary/10" : "border-border bg-card",
                    )}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[0.7rem] font-medium text-muted-foreground">{versionKindLabel(version.kind)}</span>
                      <span className="min-w-0 break-words font-medium">{versionTitle(version)}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {formatVersionDate(version.createdAt)} · {relativeTimeLabel(version.createdAt)} · {wordCountLabel(version.wordCount)}
                    </span>
                    {version.id === originalId && <span className="mt-0.5 block text-xs text-info">{ORIGINAL_VERSION_NOTE}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">{maxVersionsNote()}</p>
        </>
      )}

      {activeId !== null && (
        <div className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3" aria-label="Aperçu de la version">
          <p className="text-xs font-medium text-muted-foreground">Aperçu</p>
          {shownPreview.phase === "ready" && previewMatches && <PreviewText version={shownPreview.version} />}
          {(shownPreview.phase === "loading" || (shownPreview.phase === "ready" && !previewMatches)) && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Chargement de l&apos;aperçu…
            </p>
          )}
          {shownPreview.phase === "error" && previewMatches && (
            <p role="alert" className="text-sm text-destructive">
              {shownPreview.message}
            </p>
          )}

          {confirming ? (
            <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
              <p className="text-sm">{RESTORE_CONFIRMATION}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={restore} disabled={restoring}>
                  {restoring ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}
                  Confirmer la restauration
                </Button>
                <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={restoring}>
                  Annuler
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setConfirming(true)} disabled={shownPreview.phase !== "ready"}>
              <RotateCcw aria-hidden />
              Restaurer cette version
            </Button>
          )}
          {restoreError && (
            <p role="alert" className="text-sm text-destructive">
              {restoreError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function PreviewText({ version }: { version: WritingVersionDto }) {
  const { text, truncated } = truncatePreview(htmlToText(version.content));
  return (
    <div className="space-y-1">
      {version.title.trim() && <p className="break-words text-sm font-medium">{version.title}</p>}
      {text ? (
        <div tabIndex={0} className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          {text}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Cette version ne contient aucun texte.</p>
      )}
      {truncated && <p className="text-xs text-muted-foreground">Aperçu tronqué : le texte complet est restauré avec la version.</p>}
    </div>
  );
}

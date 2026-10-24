"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OriginalityApi } from "./overview";
import { publicationWarning, type PublicationWarning } from "./publication-warning";

/** Encart ambre (jamais rouge : l'avertissement ne bloque rien). */
export function PublicationWarningView({ warning, className }: { warning: PublicationWarning; className?: string }) {
  return (
    <div
      role="note"
      className={cn("flex min-w-0 max-w-full items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm", className)}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
      <div className="min-w-0 space-y-1 break-words">
        <p className="font-medium">{warning.title}</p>
        <p>{warning.message}</p>
        <p className="text-xs text-muted-foreground">{warning.dateLabel}</p>
      </div>
    </div>
  );
}

/** Charge le dernier relevé du document ; toute erreur est ignorée (confort, jamais bloquant). */
export function useOriginalityWarning(
  api: Pick<OriginalityApi, "getOriginality"> | undefined,
  documentId: string,
  refreshKey?: unknown,
): PublicationWarning | null {
  const [warning, setWarning] = useState<PublicationWarning | null>(null);

  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .getOriginality(documentId)
      .then((overview) => {
        if (live) setWarning(publicationWarning(overview.latest));
      })
      .catch(() => {
        if (live) setWarning(null);
      });
    return () => {
      live = false;
    };
  }, [api, documentId, refreshKey]);

  return api ? warning : null;
}

export function OriginalityWarning({
  api,
  documentId,
  refreshKey,
  className,
}: {
  api: Pick<OriginalityApi, "getOriginality"> | undefined;
  documentId: string;
  refreshKey?: unknown;
  className?: string;
}) {
  const warning = useOriginalityWarning(api, documentId, refreshKey);
  return warning ? <PublicationWarningView warning={warning} className={className} /> : null;
}

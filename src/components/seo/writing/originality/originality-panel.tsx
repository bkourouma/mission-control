"use client";

import { cn } from "@/lib/utils";
import type { WritingApi } from "../api-types";
import { OriginalityTab, type OriginalityTabProps } from "./originality-tab";

export interface OriginalityPanelProps {
  api: WritingApi;
  documentId: string;
  className?: string;
  /** Contexte de l'éditeur : sans lui (aperçu isolé), l'analyse reste possible mais sans surlignage ni sélection. */
  siteId?: string;
  content?: string;
  dirty?: boolean;
  disabled?: boolean;
  active?: boolean;
  onHighlightsChange?: OriginalityTabProps["onHighlightsChange"];
  onSelectRange?: OriginalityTabProps["onSelectRange"];
  onRunComplete?: OriginalityTabProps["onRunComplete"];
  onApplyRewrite?: OriginalityTabProps["onApplyRewrite"];
}

const NO_HIGHLIGHTS: OriginalityTabProps["onHighlightsChange"] = () => undefined;
const NO_SELECTION: OriginalityTabProps["onSelectRange"] = () => false;

/** Onglet « Originalité » du panneau latéral de l'éditeur : enveloppe de `OriginalityTab`. */
export function OriginalityPanel({
  api,
  documentId,
  className,
  siteId = "",
  content = "",
  dirty = false,
  disabled = false,
  active = true,
  onHighlightsChange = NO_HIGHLIGHTS,
  onSelectRange = NO_SELECTION,
  onRunComplete,
  onApplyRewrite,
}: OriginalityPanelProps) {
  return (
    <div className={cn("min-w-0 max-w-full", className)}>
      <OriginalityTab
        api={api}
        documentId={documentId}
        siteId={siteId}
        content={content}
        dirty={dirty}
        disabled={disabled}
        active={active}
        onHighlightsChange={onHighlightsChange}
        onSelectRange={onSelectRange}
        onRunComplete={onRunComplete}
        onApplyRewrite={onApplyRewrite}
      />
    </div>
  );
}

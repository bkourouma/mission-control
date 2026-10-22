"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { IssuePagesPanel } from "../problems/issue-pages-panel";

/**
 * Bouton « Voir les pages » d'un contrôle en problème : ouvre à la demande le panneau de ses pages (chargées par le
 * panneau lui-même, paginées). Conteneur client : l'état d'ouverture ne peut pas vivre dans la page serveur.
 */
export function CheckPagesToggle({
  siteId,
  checkId,
  label,
  auditId,
  siteLevel,
}: {
  siteId: string;
  checkId: string;
  label: string;
  auditId: string;
  siteLevel: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = `pages-${checkId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
      >
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
        {open ? "Masquer les pages" : siteLevel ? "Voir le détail" : "Voir les pages"}
      </button>
      {open && (
        <div id={panelId} className="mt-3 min-w-0">
          <IssuePagesPanel siteId={siteId} checkId={checkId} label={label} auditId={auditId} siteLevel={siteLevel} />
        </div>
      )}
    </div>
  );
}

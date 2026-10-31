"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * « Fichier versé au dépôt » : le Markdown est affiché en TEXTE BRUT dans un <pre> (jamais rendu en HTML), dans un bloc replié,
 * avec un bouton « Copier ».
 */
export function MarkdownBlock({ fileName, markdown }: { fileName: string; markdown: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(markdown);
      ok = true;
    } catch {
      ok = false;
    }
    setState(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2500);
  }

  return (
    <details className="group min-w-0 rounded-xl border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          Fichier versé au dépôt
          <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">{fileName}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground group-open:hidden">Afficher</span>
        <span className="hidden shrink-0 text-xs text-muted-foreground group-open:inline">Replier</span>
      </summary>
      <div className="space-y-3 border-t border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
            {state === "copied" ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            Copier
          </Button>
          <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {state === "copied" ? "Copié dans le presse-papiers." : state === "failed" ? "Copie impossible : sélectionnez le texte à la main." : ""}
          </span>
        </div>
        <pre tabIndex={0} aria-label={`Contenu du fichier ${fileName}`} className="max-h-[32rem] max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-xs leading-relaxed">
          {markdown}
        </pre>
      </div>
    </details>
  );
}

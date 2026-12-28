"use client";

import { Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Infobulle d'aide accessible : bouton « i » focalisable, qui s'ouvre au clic, au toucher, au survol et au focus,
 * et se ferme à Échap, à un nouveau clic ou en cliquant ailleurs. Le texte est dans un élément role="tooltip"
 * relié au bouton par aria-describedby (il reste lisible par les lecteurs d'écran même fermé).
 * Le conteneur voisin le plus proche positionné (`relative`, ex. la carte) sert de repère : l'infobulle s'étale sur sa largeur.
 */
export function InfoTip({ label, text, className }: { label: string; text: string; className?: string }) {
  const id = useId();
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const open = pinned || hovered;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinned(false);
        setHovered(false);
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <span ref={rootRef} className={cn("inline-flex shrink-0", className)} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <button
        type="button"
        aria-label={`Aide : ${label}`}
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setPinned((p) => !p)}
        onBlur={(e) => {
          if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setPinned(false);
        }}
        className="relative z-10 inline-flex size-5 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-3 pointer-coarse:-mr-2 pointer-coarse:size-11"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        className="absolute inset-x-2 top-10 z-30 rounded-lg border border-border bg-popover px-3 py-2 text-left text-xs font-normal leading-snug break-words whitespace-normal text-popover-foreground shadow-md"
      >
        {text}
      </span>
    </span>
  );
}

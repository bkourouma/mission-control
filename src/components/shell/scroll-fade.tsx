"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { scrollHints } from "./scroll-hints";

const FADE = "pointer-events-none absolute inset-x-0 h-8 from-sidebar to-transparent transition-opacity motion-reduce:transition-none";

/** Zone qui défile sans barre visible, avec un fondu en haut et en bas tant qu'il reste du contenu. */
export function ScrollFade({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [hints, setHints] = useState({ top: false, bottom: false });

  function update() {
    const node = viewport.current;
    if (!node) return;
    const next = scrollHints(node);
    setHints((current) => (current.top === next.top && current.bottom === next.bottom ? current : next));
  }

  useEffect(() => {
    // L'observateur donne aussi la première mesure.
    const observer = new ResizeObserver(() => update());
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={viewport} onScroll={update} className="no-scrollbar h-full overflow-x-hidden overflow-y-auto overscroll-contain">
        <div ref={content}>{children}</div>
      </div>
      <div aria-hidden className={cn(FADE, "top-0 bg-linear-to-b", hints.top ? "opacity-100" : "opacity-0")} />
      <div aria-hidden className={cn(FADE, "bottom-0 bg-linear-to-t", hints.bottom ? "opacity-100" : "opacity-0")} />
    </div>
  );
}

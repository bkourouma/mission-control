"use client";

import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Suivi en direct : on reste en bas tant que l'utilisateur n'est pas remonté lire plus haut. */
export function useFollow(active: boolean, count: number) {
  const [follow, setFollow] = useState(true);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setFollow(document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (follow && active) end.current?.scrollIntoView({ block: "end" });
  }, [count, follow, active]);

  const resume = () => {
    setFollow(true);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    end.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "end" });
  };

  return { end, showResume: active && !follow, resume };
}

export function FollowButton({ onClick }: { onClick: () => void }) {
  return (
    <Button aria-label="Revenir au bas et suivre en direct" className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 shadow-lg md:bottom-6" onClick={onClick}>
      <ArrowDown data-icon="inline-start" aria-hidden /> Suivre en direct
    </Button>
  );
}

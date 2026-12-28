"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";

const LIMIT = 10;

/** Listes longues : les 10 premiers éléments, puis un bouton pour voir le reste (et le replier). */
export function useShowMore<T>(items: T[], one: string, many: string) {
  const [all, setAll] = useState(false);
  const hidden = items.length - LIMIT;
  return {
    visible: all ? items : items.slice(0, LIMIT),
    toggle:
      hidden > 0 ? (
        <Button type="button" variant="outline" size="sm" className="self-start" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Réduire" : hidden === 1 ? `Afficher 1 autre ${one}` : `Afficher les ${hidden} autres ${many}`}
        </Button>
      ) : null,
  };
}

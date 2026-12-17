"use client";

import Link from "next/link";
import { FileText } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LIBELLES_PIECES } from "./pieces-jointes-logic";

/** Carte « document créé / modifié par le superviseur » : lien vers l'écran Rédaction. */
export function CarteDocument({ chemin, libelle, resume }: { chemin: string; libelle: string; resume: string }) {
  const texte = resume.replace(/\s*Écran\s*:.*$/, "").trim();
  return (
    <div data-carte="document" className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-sm">
      <FileText aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{libelle}</p>
        {texte !== "" ? <p className="truncate text-xs text-muted-foreground">{texte}</p> : null}
      </div>
      <Link href={chemin} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}>
        {LIBELLES_PIECES.ouvrirDocument}
      </Link>
    </div>
  );
}

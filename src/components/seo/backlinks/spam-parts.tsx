"use client";

/** Éléments d'affichage du score de spam et du désaveu dans les tableaux Backlinks. */
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { useId } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { SPAM_FILTER_HELP, SPAM_PROVIDER_NOTE, formatSpamScore, isSpamWatch, spamLevelLabel } from "@/lib/seo/backlinks/toxicity";
import { cn } from "@/lib/utils";
import { disavowPageHref, type DisavowTarget } from "./disavow-logic";
import { EMPTY_CELL } from "./parts";

/** Score de spam d'une ligne : chiffre et niveau en texte ; « à surveiller » sobre (pas de rouge). Inconnu : « — ». */
export function SpamCell({ score }: { score: number | null }) {
  if (score === null) return EMPTY_CELL;
  const watch = isSpamWatch(score);
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <span className="tabular-nums">{formatSpamScore(score)}</span>
      <span className={cn("rounded-sm px-1.5 py-px text-[0.7rem] leading-4", watch ? "border border-border bg-muted font-medium text-foreground" : "text-muted-foreground")}>
        {spamLevelLabel(score)}
      </span>
    </span>
  );
}

/** Case « À surveiller seulement » avec l'explication du seuil. */
export function SpamFilterToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  const helpId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-10">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={helpId}
          className="size-4 rounded-[4px] accent-primary focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none pointer-coarse:size-5"
        />
        À surveiller seulement
      </label>
      <p id={helpId} className="max-w-prose text-xs text-muted-foreground">
        {SPAM_FILTER_HELP}
      </p>
    </div>
  );
}

/** Bouton de ligne : ouvre la boîte de dialogue, ou mention si la ligne est déjà dans la liste. */
export function DisavowRowAction({ inList, target, onAdd }: { inList: boolean; target: DisavowTarget; onAdd: (target: DisavowTarget) => void }) {
  if (inList) return <span className="text-xs whitespace-nowrap text-muted-foreground">Dans la liste de désaveu</span>;
  return (
    <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" onClick={() => onAdd(target)}>
      <ShieldAlert aria-hidden /> Ajouter au désaveu
    </Button>
  );
}

/** Lien vers la page de gestion de la liste. */
export function DisavowPageLink({ siteId }: { siteId: string }) {
  return (
    <Link href={disavowPageHref(siteId)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-10")}>
      Gérer la liste de désaveu
    </Link>
  );
}

/** Mention de prudence sous les tableaux. */
export function SpamNote() {
  return <p className="text-xs text-muted-foreground">Le score de spam va de 0 à 100. {SPAM_PROVIDER_NOTE}</p>;
}

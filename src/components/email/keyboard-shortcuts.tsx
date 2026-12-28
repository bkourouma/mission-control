"use client";

import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["j"], label: "Message suivant" },
  { keys: ["k"], label: "Message précédent" },
  { keys: ["r"], label: "Répondre" },
  { keys: ["u"], label: "Marquer lu ou non lu" },
  { keys: ["e"], label: "Archiver" },
  { keys: ["/"], label: "Rechercher" },
  { keys: ["Échap"], label: "Fermer le message" },
  { keys: ["Ctrl", "Entrée"], label: "Envoyer la réponse" },
];

export function ShortcutList({ className }: { className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[auto_auto] justify-center gap-x-4 gap-y-1.5 text-left", className)}>
      {SHORTCUTS.map((s) => (
        <div key={s.label} className="contents">
          <dt className="flex items-center justify-end gap-1">
            {s.keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </dt>
          <dd className="type-caption self-center text-muted-foreground">{s.label}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Aide des raccourcis, réservée à l'ordinateur (largeur « lg » avec une souris). */
export function ShortcutHelp() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="ghost" className="hidden pointer-fine:lg:inline-flex" />}>
        <Keyboard data-icon="inline-start" aria-hidden /> Raccourcis
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Raccourcis clavier</DialogTitle>
          <DialogDescription>Ils fonctionnent quand aucun champ n&apos;est en cours de saisie et qu&apos;aucune réponse n&apos;est commencée.</DialogDescription>
        </DialogHeader>
        <ShortcutList className="justify-start" />
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { hardNavigate } from "@/lib/navigate";
import { Loader2, LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type LogoutButtonProps = {
  className?: string;
  variant?: "ghost" | "outline";
  label?: string;
  /** Classes du texte : `sr-only` (au besoin responsive) pour n'afficher que l'icône dans le rail. */
  labelClassName?: string;
  /** Infobulle à droite, quand le texte est masqué. */
  tooltip?: boolean;
};

/** Ferme la session de ce navigateur (le cookie est effacé par le serveur) puis retourne à la page de connexion. */
export function LogoutButton({ className, variant = "ghost", label = "Se déconnecter", labelClassName, tooltip = false }: LogoutButtonProps) {
  const [busy, setBusy] = useState(false);
  const button = (
    <Button
      type="button"
      variant={variant}
      size="sm"
      className={cn("justify-start", className)}
      disabled={busy}
      aria-label={busy ? "Déconnexion en cours" : label}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await fetch("/api/auth/login", { method: "DELETE" });
        } finally {
          hardNavigate("/login");
        }
      }}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <LogOut className="size-3.5" aria-hidden />}
      <span className={labelClassName}>{busy ? "Déconnexion…" : label}</span>
    </Button>
  );
  return (
    <Tooltip disabled={!tooltip}>
      <TooltipTrigger render={button} />
      {tooltip && <TooltipContent side="right">{label}</TooltipContent>}
    </Tooltip>
  );
}

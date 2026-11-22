"use client";

import { hardNavigate } from "@/lib/navigate";
import { Loader2, LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Ferme la session de ce navigateur (le cookie est effacé par le serveur) puis retourne à la page de connexion. */
export function LogoutButton({ className, variant = "ghost", label = "Se déconnecter" }: { className?: string; variant?: "ghost" | "outline"; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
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
      {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <LogOut className="size-3.5" aria-hidden />} {busy ? "Déconnexion…" : label}
    </Button>
  );
}

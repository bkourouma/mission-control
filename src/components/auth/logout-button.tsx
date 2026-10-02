"use client";

import { hardNavigate } from "@/lib/navigate";
import { LogOut } from "lucide-react";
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
      onClick={async () => {
        setBusy(true);
        try {
          await fetch("/api/auth/login", { method: "DELETE" });
        } finally {
          hardNavigate("/login");
        }
      }}
    >
      <LogOut className="size-3.5" /> {label}
    </Button>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Rafraîchit les blocs rendus côté serveur (OpenClaw, WhatsApp, projets) sans recharger la page. */
export function AutoRefresh({ everyMs = 30_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}

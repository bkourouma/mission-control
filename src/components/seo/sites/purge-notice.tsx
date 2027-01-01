"use client";

import { Hourglass } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Alert } from "@/components/ui/alert";
import type { SitePurgeState } from "@/lib/seo/sites-types";
import { PURGE_REFRESH_MS, purgeMessages, shouldAutoRefresh } from "./purge-notice-logic";

/**
 * Encart sobre « suppression en cours » (changement de propriété Search Console / GA4).
 * Tant que la purge dure, la page se rafraîchit toutes les 5 s (pause quand l'onglet est caché) ;
 * quand le serveur n'indique plus de purge, l'encart disparaît de lui-même.
 */
export function PurgeNotice({ purging }: { purging?: SitePurgeState }) {
  const router = useRouter();
  const messages = purgeMessages(purging);
  const active = messages.length > 0;

  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const sync = () => {
      stop();
      if (shouldAutoRefresh(purging, document.visibilityState === "visible")) timer = setInterval(() => router.refresh(), PURGE_REFRESH_MS);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stop();
    };
  }, [active, purging, router]);

  if (!active) return null;
  return (
    <Alert variant="info" icon={<Hourglass />}>
      {messages.map((m) => (
        <p key={m}>{m}</p>
      ))}
    </Alert>
  );
}

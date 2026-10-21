"use client";

import { Hourglass } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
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
    <div role="status" className="space-y-1 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm">
      {messages.map((m) => (
        <p key={m} className="flex items-start gap-2 text-muted-foreground">
          <Hourglass className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{m}</span>
        </p>
      ))}
    </div>
  );
}

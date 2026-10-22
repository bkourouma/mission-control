"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { fetchRecalculating } from "./api";
import { RECALC_DONE_TOAST, RECALC_MAX_MS, RECALC_POLL_MS, recalcBannerText, recalcDecision } from "./recalc-logic";
import { startPoller } from "./runs-logic";

/**
 * Bandeau « Recalcul en cours » : rend null si aucun recalcul n'est en cours. Sinon interroge le serveur toutes les 5 s
 * jusqu'au retour à faux (sur l'audit `auditId`, sinon le dernier audit lisible), puis recharge les données de la page. Arrêt de sécurité après 3 minutes.
 */
export function RecalcWatcher({ siteId, auditId, recalculating }: { siteId: string; auditId?: string; recalculating: boolean }) {
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!recalculating) return;
    let actif = true;
    const arreter = startPoller({
      intervalMs: RECALC_POLL_MS,
      maxMs: RECALC_MAX_MS,
      step: async () => {
        const encore = await fetchRecalculating(siteId, auditId);
        if (!actif) return "stop";
        if (recalcDecision(encore) === "stop") {
          toast.success(RECALC_DONE_TOAST);
          router.refresh();
          return "stop";
        }
        return "continue";
      },
      onTimeout: () => {
        if (actif) setTimedOut(true);
      },
    });
    return () => {
      actif = false;
      arreter();
    };
  }, [siteId, auditId, recalculating, router]);

  if (!recalculating) return null;
  const Icone = timedOut ? TriangleAlert : Loader2;
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-border bg-card p-3 text-sm">
      <Icone className={timedOut ? "mt-0.5 size-4 shrink-0 text-high" : "mt-0.5 size-4 shrink-0 animate-spin text-info"} aria-hidden />
      <p>{recalcBannerText(timedOut)}</p>
    </div>
  );
}

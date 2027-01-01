"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { InfoTip } from "@/components/seo/ui/info-tip";
import type { ReleveRun } from "@/lib/seo/rank-releve-types";
import { finishedRunIds } from "./releve-logic";
import { ReleveNow } from "./releve-now";
import { ReleveQuotidien } from "./releve-quotidien";
import { ReleveStatus } from "./releve-status";
import { useReleveState } from "./use-releve-state";

/** Section « Relevés » du panneau de gestion : « Relever maintenant » et état des relevés autour d'UN seul état partagé. */
export function ReleveSection({ siteId }: { siteId: string }) {
  const router = useRouter();
  const { state, error, refresh } = useReleveState(siteId);
  const previous = useRef<ReleveRun[] | null>(null);

  // Une demande qui vient de se terminer : le tableau serveur relit les nouvelles positions (une seule fois par fin).
  useEffect(() => {
    if (!state) return;
    const before = previous.current;
    previous.current = state.runs;
    if (!before) return;
    const finished = finishedRunIds(before, state.runs);
    if (finished.length === 0) return;
    const runs = state.runs.filter((r) => finished.includes(r.id));
    if (runs.some((r) => r.status === "failed" || r.status === "partial")) toast.error("Un relevé a échoué ou n'est que partiel : voir l'état des relevés.");
    else toast.success("Relevé terminé : positions mises à jour.");
    router.refresh();
  }, [state, router]);

  return (
    <section aria-label="Relevés des positions" className="relative min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <h2 className="type-section-title flex items-center gap-1.5">
        Relevés des positions
        <InfoTip
          label="Relevé"
          text="Un relevé consiste à interroger Google pour savoir à quelle place votre site apparaît pour un mot-clé. Il est fait automatiquement chaque semaine ; « Relever maintenant » en lance un de plus, à vos frais."
        />
      </h2>
      <ReleveNow siteId={siteId} state={state} onLaunched={() => void refresh()} />
      <ReleveStatus state={state} error={error} />
      <ReleveQuotidien siteId={siteId} />
    </section>
  );
}

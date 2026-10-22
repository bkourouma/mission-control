"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { describeOutcome, MAX_POLL_MS, POLL_TIMEOUT_MESSAGE, SUMMARY_POLL_MS } from "./measure-logic";
import type { OutcomeTone } from "./measure-logic";
import { fetchSpeedSummary, requestMeasure } from "./speed-client";
import type { ForceUsageView, MeasureOutcome } from "./speed-client";

export type RunMessage = { tone: OutcomeTone; text: string };

/**
 * Lance une mesure et suit son avancement : interrogation de la synthèse toutes les `SUMMARY_POLL_MS` tant que
 * `running` est vrai (minuteries chaînées, nettoyées au démontage), puis rafraîchissement de la page.
 */
export function useMeasureRun(siteId: string, initialRunning: boolean) {
  const router = useRouter();
  const [running, setRunning] = useState(initialRunning);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<RunMessage | null>(null);
  const [outcome, setOutcome] = useState<MeasureOutcome | null>(null);
  const [forceLimit, setForceLimit] = useState<ForceUsageView | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmounted = useRef(false);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const debut = Date.now();
    const tick = async () => {
      if (unmounted.current) return;
      if (Date.now() - debut > MAX_POLL_MS) {
        setRunning(false);
        setMessage({ tone: "warning", text: POLL_TIMEOUT_MESSAGE });
        return;
      }
      try {
        const s = await fetchSpeedSummary(siteId);
        if (unmounted.current) return;
        if (!s.running) {
          setRunning(false);
          setMessage(null);
          toast.success("Mesures terminées");
          router.refresh();
          return;
        }
      } catch {
        /* erreur réseau passagère : on réessaie */
      }
      if (!unmounted.current) timer.current = setTimeout(() => void tick(), SUMMARY_POLL_MS);
    };
    timer.current = setTimeout(() => void tick(), SUMMARY_POLL_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [running, siteId, router]);

  const start = useCallback(
    async (opts?: { url?: string; force?: boolean }) => {
      setBusy(true);
      setMessage(null);
      const o = await requestMeasure(siteId, opts);
      if (unmounted.current) return;
      setBusy(false);
      setOutcome(o);
      if ((o.kind === "started" || o.kind === "nothing") && o.forceLimit) setForceLimit(o.forceLimit);
      setMessage(describeOutcome(o));
      if (o.kind === "started" || o.kind === "running") setRunning(true);
    },
    [siteId],
  );

  return { running, busy, message, outcome, forceLimit, start };
}

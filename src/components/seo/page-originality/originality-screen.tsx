"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { PageOriginalityResponse } from "@/lib/seo/page-originality/ports";
import { createPageOriginalityApi, describePageOriginalityError, PageOriginalityApiError, type PageOriginalityApi } from "./api-source";
import { HistoryList } from "./history-list";
import { OriginalityIssuesPanel } from "./issues-panel";
import { LaunchPanel } from "./launch-panel";
import { canStartScan, isRunning, pollScan, progressText, scanStatusMessage, summarySentence } from "./logic";
import { ProgressPanel } from "./progress-panel";
import { ResultsTable } from "./results-table";
import { ScanSummary } from "./scan-summary";

type Load = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; data: PageOriginalityResponse };

type Notice = { kind: "no_pages" | "archived" | "error"; message: string };

/**
 * Écran « Originalité des pages publiées » : lancement, suivi par interrogation, annulation, tableau des notes et historique.
 * `api` est injectable (tests) ; `initial` évite le chargement initial (rendu serveur de test).
 */
export function PageOriginalityScreen({ siteId, api: injected, initial }: { siteId: string; api?: PageOriginalityApi; initial?: PageOriginalityResponse }) {
  const api = useMemo(() => injected ?? createPageOriginalityApi(siteId), [injected, siteId]);
  const [load, setLoad] = useState<Load>(initial ? { phase: "ready", data: initial } : { phase: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [archived, setArchived] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const ticket = useRef(0);

  const refresh = useCallback(async () => {
    const t = ++ticket.current;
    setLoad({ phase: "loading" });
    try {
      const data = await api.latest();
      if (t === ticket.current) setLoad({ phase: "ready", data });
    } catch (e) {
      if (t === ticket.current) setLoad({ phase: "error", message: describePageOriginalityError(e) });
    }
  }, [api]);

  useEffect(() => {
    if (initial) return;
    // Chargement initial : l'état de départ est déjà « loading ».
    let alive = true;
    api
      .latest()
      .then((fresh) => {
        if (alive) setLoad({ phase: "ready", data: fresh });
      })
      .catch((e) => {
        if (alive) setLoad({ phase: "error", message: describePageOriginalityError(e) });
      });
    return () => {
      alive = false;
    };
  }, [api, initial]);

  const data = load.phase === "ready" ? load.data : null;
  const runningId = data && isRunning(data.scan) ? data.scan!.id : null;

  // Suivi : une interrogation toutes les 2 s tant que l'analyse affichée est en cours ; abandon propre au démontage.
  useEffect(() => {
    if (!runningId) return;
    let cancelled = false;
    void pollScan({
      fetchScan: () => api.scan(runningId),
      isCancelled: () => cancelled,
      onUpdate: (response) => setLoad({ phase: "ready", data: response }),
      onError: (e) => setNotice({ kind: "error", message: `Le suivi de l'analyse a été interrompu : ${describePageOriginalityError(e)}` }),
    });
    return () => {
      cancelled = true;
    };
  }, [api, runningId]);

  const reloadQuietly = useCallback(async () => {
    const t = ++ticket.current;
    try {
      const fresh = await api.latest();
      if (t === ticket.current) {
        setLoad({ phase: "ready", data: fresh });
        setViewingId(null);
      }
    } catch (e) {
      if (t === ticket.current) setNotice({ kind: "error", message: describePageOriginalityError(e) });
    }
  }, [api]);

  const start = useCallback(async () => {
    setNotice(null);
    setStarting(true);
    try {
      await api.start();
      await reloadQuietly();
    } catch (e) {
      if (e instanceof PageOriginalityApiError && e.code === "scan_running") {
        // Une analyse tourne déjà : on reprend son suivi.
        await reloadQuietly();
      } else if (e instanceof PageOriginalityApiError && e.code === "no_pages") {
        setNotice({ kind: "no_pages", message: e.message });
      } else if (e instanceof PageOriginalityApiError && e.code === "site_archived") {
        setArchived(true);
        setNotice({ kind: "archived", message: e.message });
      } else {
        setNotice({ kind: "error", message: describePageOriginalityError(e) });
      }
    } finally {
      setStarting(false);
    }
  }, [api, reloadQuietly]);

  const cancel = useCallback(
    async (scanId: string) => {
      setNotice(null);
      setCancelling(true);
      try {
        await api.cancel(scanId);
      } catch (e) {
        // « Déjà terminée » n'est pas une erreur pour l'utilisateur : on affiche simplement l'état à jour.
        if (!(e instanceof PageOriginalityApiError && e.code === "scan_finished")) setNotice({ kind: "error", message: describePageOriginalityError(e) });
      }
      await reloadQuietly();
      setCancelling(false);
    },
    [api, reloadQuietly],
  );

  const viewScan = useCallback(
    async (scanId: string) => {
      setNotice(null);
      setViewingId(scanId);
      const t = ++ticket.current;
      try {
        const fresh = await api.scan(scanId);
        if (t === ticket.current) setLoad({ phase: "ready", data: fresh });
      } catch (e) {
        if (t === ticket.current) setNotice({ kind: "error", message: describePageOriginalityError(e) });
      } finally {
        if (t === ticket.current) setViewingId(null);
      }
    },
    [api],
  );

  if (load.phase === "loading") {
    return (
      <div className="space-y-4" aria-busy="true">
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Chargement des analyses d&apos;originalité…
        </p>
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  if (load.phase === "error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{load.message}</span>
        </p>
        <Button type="button" variant="outline" onClick={() => void refresh()} className="h-10 pointer-coarse:h-11">
          Réessayer
        </Button>
      </div>
    );
  }

  const { scan, items, history } = load.data;
  const running = isRunning(scan);
  const latestId = history[0]?.id ?? scan?.id ?? null;
  const viewingOlder = scan !== null && latestId !== null && scan.id !== latestId;
  const canStart = canStartScan(history[0] ?? scan, archived);

  let liveMessage = "";
  if (scan && running) liveMessage = `Analyse en cours : ${progressText(scan)}`;
  else if (scan?.status === "DONE") liveMessage = `Analyse terminée : ${summarySentence(items)}`;
  else if (scan) liveMessage = scanStatusMessage(scan) ?? "";

  return (
    <div className="min-w-0 space-y-5">
      <p role="status" aria-live="polite" className="sr-only">
        {liveMessage}
      </p>

      {notice && (
        <div role={notice.kind === "error" ? "alert" : "status"} className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
          <p className={notice.kind === "error" ? "text-destructive" : undefined}>{notice.message}</p>
          {notice.kind === "no_pages" && (
            <Link href={`/seo/${encodeURIComponent(siteId)}/audit`} className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Aller à l&apos;audit du site
            </Link>
          )}
        </div>
      )}

      {running && scan && !viewingOlder ? (
        <ProgressPanel scan={scan} cancelling={cancelling} onCancel={() => void cancel(scan.id)} />
      ) : (
        <LaunchPanel canStart={canStart} starting={starting} hasPreviousScan={scan !== null} onStart={() => void start()} />
      )}

      {viewingOlder && (
        <p className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          Vous consultez une analyse plus ancienne.
          <Button type="button" variant="outline" size="sm" onClick={() => void reloadQuietly()} className="min-h-11">
            Revenir à la dernière analyse
          </Button>
        </p>
      )}

      {scan === null ? (
        <section className="rounded-xl border border-dashed border-border p-6 text-center">
          <h2 className="text-base font-semibold">Aucune analyse pour le moment</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Lancez l&apos;analyse pour savoir quelles pages publiées de votre site reprennent trop les mêmes textes.</p>
        </section>
      ) : (
        <>
          <ScanSummary scan={scan} items={items} />
          {items.length > 0 ? (
            <>
              <OriginalityIssuesPanel siteId={siteId} items={items} />
              <ResultsTable key={scan.id} siteId={siteId} items={items} />
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {running ? "Les notes apparaîtront ici au fil de l'analyse." : "Aucune page n'a été notée dans cette analyse."}
            </p>
          )}
        </>
      )}

      <HistoryList history={history} currentId={scan?.id ?? null} loadingId={viewingId} onView={(id) => void viewScan(id)} />
    </div>
  );
}

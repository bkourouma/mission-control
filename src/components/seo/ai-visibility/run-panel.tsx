"use client";

import { AlertTriangle, CheckCircle2, Loader2, Play, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useReducer, useRef, useState } from "react";
import { describeUnknownModels } from "@/lib/seo/ai-visibility/quote";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InfoTip } from "../ui/info-tip";
import type { VisibilityModelDto, VisibilityOverviewDto, VisibilityQuoteDto, VisibilityRunDto } from "@/lib/seo/ai-visibility/api-types";
import { describeVisibilityError, isCostChanged, type VisibilityApi } from "./api-source";
import { canResumeRun, canStartRun, formatUsd, modelLabelOf, resumeQuoteLabel, runProgress, runStateLabel } from "./logic";
import { initialRunFlow, pollRun, runFlowReducer } from "./run-flow";

type RunApi = Pick<VisibilityApi, "quote" | "startRun" | "runStatus" | "cancelRun">;
type RunOverview = Pick<VisibilityOverviewDto, "site" | "ai" | "prompts" | "activeRun" | "models">;

/** Lancement d'un relevé : devis affiché AVANT confirmation, suivi de la progression, reprise d'un relevé interrompu. */
export function RunPanel({ overview, api, onRunFinished }: { overview: RunOverview; api: RunApi; onRunFinished: () => void }) {
  const uid = useId();
  const [flow, dispatch] = useReducer(runFlowReducer, overview.activeRun, initialRunFlow);
  const apiRef = useRef(api);
  const finishedRef = useRef(onRunFinished);
  useEffect(() => {
    apiRef.current = api;
    finishedRef.current = onRunFinished;
  });

  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  const runningId = flow.phase === "running" ? flow.run.id : null;
  useEffect(() => {
    if (!runningId) return;
    let cancelled = false;
    void pollRun({
      runStatus: (id) => apiRef.current.runStatus(id),
      runId: runningId,
      isCancelled: () => cancelled,
      onUpdate: (run) => dispatch({ type: "progress", run }),
      onStalled: () => dispatch({ type: "stalled" }),
      onError: (e) => dispatch({ type: "failed", message: describeVisibilityError(e) }),
    });
    return () => {
      cancelled = true;
    };
  }, [runningId]);

  const doneId = flow.phase === "done" || flow.phase === "cancelled" ? flow.run.id : null;
  useEffect(() => {
    if (doneId) finishedRef.current();
  }, [doneId]);

  async function fetchQuote() {
    try {
      dispatch({ type: "quoted", quote: await apiRef.current.quote() });
    } catch (e) {
      dispatch({ type: "failed", message: describeVisibilityError(e) });
    }
  }

  function ask() {
    dispatch({ type: "ask" });
    void fetchQuote();
  }

  async function cancelRun(runId: string) {
    setConfirmCancelId(null);
    setCancelling(true);
    setCancelError(null);
    try {
      const { run } = await apiRef.current.cancelRun(runId);
      dispatch({ type: "cancelled", run });
    } catch (e) {
      setCancelError(describeVisibilityError(e));
    } finally {
      setCancelling(false);
    }
  }

  async function start(body: { maxCostUsd?: number; resumeRunId?: string }) {
    try {
      const { run } = await apiRef.current.startRun(body);
      dispatch({ type: "started", run });
    } catch (e) {
      if (isCostChanged(e)) {
        dispatch({ type: "costChanged", message: describeVisibilityError(e) });
        await fetchQuote();
      } else {
        dispatch({ type: "failed", message: describeVisibilityError(e) });
      }
    }
  }

  const startGate = canStartRun(overview);
  const idleLike = flow.phase === "idle" || flow.phase === "done" || flow.phase === "error" || flow.phase === "cancelled";
  const candidate = flow.phase === "done" || flow.phase === "cancelled" ? flow.run : overview.activeRun;
  const resumeGate = canResumeRun({ site: overview.site, ai: overview.ai, activeRun: candidate });
  const resumable: VisibilityRunDto | null = idleLike && resumeGate.allowed ? candidate : null;

  const resumeQuote = resumable ? resumeQuoteLabel(resumable) : null;
  const quoteBlocked = flow.phase === "confirm" && flow.quote.block !== null;
  const errorNeedsSettings = flow.phase === "error" && /plafond|configur|clé/i.test(flow.message);
  const settingsHint = quoteBlocked || errorNeedsSettings || (idleLike && !overview.site.archived && !overview.ai.configured);

  return (
    <section aria-labelledby={`${uid}-title`} className="relative rounded-xl border border-border bg-card p-4">
      <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
        Relevé de visibilité
        <InfoTip
          label="relevé de visibilité"
          text="Un relevé, c'est une série de questions (les invites) posées à chaque assistant d'IA. On note ensuite si les réponses citent votre site. Plus il y a d'invites et de modèles, plus le relevé coûte cher."
        />
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Un relevé pose vos invites actives à chaque modèle d&apos;IA. Il consomme du crédit d&apos;IA : le coût estimé vous est présenté avant tout lancement.
      </p>

      {flow.phase === "quoting" && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Calcul du devis…
        </p>
      )}
      {flow.phase === "quoting" && flow.notice && (
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          {flow.notice}
        </p>
      )}

      {flow.phase === "confirm" && (
        <QuoteSummary
          dto={flow.quote}
          models={overview.models}
          notice={flow.notice}
          onConfirm={() => {
            dispatch({ type: "confirm" });
            void start({ maxCostUsd: flow.quote.quote.totalUsd });
          }}
          onCancel={() => dispatch({ type: "cancel" })}
        />
      )}

      {flow.phase === "starting" && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Démarrage du relevé…
        </p>
      )}

      {(flow.phase === "running" || flow.phase === "stalled") && (
        <>
          <Progress run={flow.run} stalled={flow.phase === "stalled"} />
          {flow.run.cancellable && (
            <div className="mt-3">
              <Button type="button" variant="outline" onClick={() => setConfirmCancelId(flow.run.id)} disabled={cancelling} className="pointer-coarse:h-10">
                {cancelling ? <Loader2 className="animate-spin" aria-hidden /> : <XCircle aria-hidden />} Annuler le relevé
              </Button>
            </div>
          )}
          {cancelError && (
            <p role="alert" className="mt-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {cancelError}
            </p>
          )}
        </>
      )}

      {flow.phase === "cancelled" && (
        <p role="status" className="mt-3 text-sm">
          Relevé annulé : vous pouvez le reprendre.
        </p>
      )}

      {flow.phase === "done" && <DoneNotice run={flow.run} />}

      {flow.phase === "error" && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{flow.message}</span>
        </p>
      )}

      {resumable && flow.phase !== "done" && flow.phase !== "cancelled" && (
        <p className="mt-3 text-sm">
          Le dernier relevé est <strong>{runStateLabel(resumable.state).toLowerCase()}</strong> ({runProgress(resumable).label}).
          {resumable.message ? ` ${resumable.message}` : ""}
        </p>
      )}

      {idleLike && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" className="pointer-coarse:h-10" onClick={ask} disabled={!startGate.allowed} aria-describedby={startGate.allowed ? undefined : `${uid}-gate`}>
            <Play aria-hidden /> Lancer un relevé
          </Button>
          {resumable && (
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-10"
              onClick={() => {
                dispatch({ type: "resume" });
                void start({ resumeRunId: resumable.id });
              }}
            >
              <RotateCcw aria-hidden /> Reprendre le relevé
            </Button>
          )}
        </div>
      )}
      {idleLike && !startGate.allowed && (
        <p id={`${uid}-gate`} className="mt-2 text-sm text-muted-foreground">
          {startGate.reason}
        </p>
      )}
      {settingsHint && (
        <p className="mt-2 text-sm">
          <Link href={`/seo/${encodeURIComponent(overview.site.id)}/parametres#ia`} className="font-medium text-primary underline underline-offset-2">
            Ouvrir Paramètres › IA
          </Link>
        </p>
      )}
      {idleLike && resumable && (
        <p className="mt-1 text-xs text-muted-foreground">
          La reprise ne demande que les réponses manquantes.
          {resumeQuote ? ` ${resumeQuote}` : ""}
        </p>
      )}
      <Dialog open={confirmCancelId !== null} onOpenChange={(v) => (v ? undefined : setConfirmCancelId(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Annuler le relevé en cours ?</DialogTitle>
            <DialogDescription>Les réponses déjà obtenues sont conservées et vous pourrez reprendre le relevé plus tard.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmCancelId(null)} className="pointer-coarse:h-10">
              Continuer le relevé
            </Button>
            <Button type="button" variant="destructive" onClick={() => confirmCancelId && void cancelRun(confirmCancelId)} className="pointer-coarse:h-10">
              Oui, annuler le relevé
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function QuoteSummary({
  dto,
  models,
  notice,
  onConfirm,
  onCancel,
}: {
  dto: VisibilityQuoteDto;
  models: VisibilityModelDto[];
  notice?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { quote, block } = dto;
  const unknownModels = describeUnknownModels(quote);
  return (
    <div className="mt-3 rounded-md border border-border bg-muted/30 p-3" role="group" aria-label="Devis du relevé">
      <h3 className="text-sm font-semibold">Devis du relevé</h3>
      {notice && (
        <p role="alert" className="mt-1 text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Appels</dt>
        <dd className="tabular-nums">
          {quote.calls} ({quote.prompts} invite{quote.prompts > 1 ? "s" : ""} × {quote.models.length} modèle{quote.models.length > 1 ? "s" : ""})
        </dd>
        <dt className="text-muted-foreground">Modèles</dt>
        <dd className="min-w-0 break-words">{quote.models.map((m) => modelLabelOf(models, m)).join(", ") || "—"}</dd>
        <dt className="text-muted-foreground">Coût estimé</dt>
        <dd className="tabular-nums">
          au plus <strong>{formatUsd(quote.totalUsd)}</strong>
        </dd>
        <dt className="text-muted-foreground">Reste du plafond</dt>
        <dd className="tabular-nums">{quote.remainingUsd === null ? "inconnu" : `${formatUsd(quote.remainingUsd)} ce mois-ci`}</dd>
      </dl>
      {unknownModels && <p className="mt-2 text-sm text-muted-foreground">{unknownModels}</p>}
      {block && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{block.message}</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} disabled={block !== null} className="pointer-coarse:h-10">
          Confirmer et lancer ({formatUsd(quote.totalUsd)} au plus)
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:h-10">
          Annuler
        </Button>
      </div>
    </div>
  );
}

function Progress({ run, stalled }: { run: VisibilityRunDto; stalled: boolean }) {
  const p = runProgress(run);
  return (
    <div className="mt-3" aria-live="polite">
      <p className="flex items-center gap-2 text-sm">
        {!stalled && <Loader2 className="size-4 animate-spin" aria-hidden />}
        <span>
          Relevé en cours : <strong>{p.label}</strong>
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="Progression du relevé"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p.percent}
        aria-valuetext={p.label}
        className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${p.percent}%` }} />
      </div>
      {stalled && <p className="mt-2 text-sm text-muted-foreground">Le suivi automatique s&apos;est arrêté. Rechargez la page pour voir l&apos;avancement du relevé.</p>}
    </div>
  );
}

function DoneNotice({ run }: { run: VisibilityRunDto }) {
  const p = runProgress(run);
  if (run.state === "DONE") {
    return (
      <p role="status" className="mt-3 flex items-start gap-2 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
        <span>
          Relevé terminé : {p.label}. Coût : {formatUsd(run.costUsd)}.
        </span>
      </p>
    );
  }
  return (
    <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        Relevé {runStateLabel(run.state).toLowerCase()} : {p.label}. {run.message ?? ""}
      </span>
    </p>
  );
}

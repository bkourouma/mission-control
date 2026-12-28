"use client";

import { Check, CheckCircle2, CircleAlert, FileCheck, FileText, type LucideIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { useActionLock, useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { REPORT_RUN_STATUS_LABELS, SUMMARY_MAX_CHARS, type ReportRunStatus, type SeoReportDto, type SeoReportRunDto } from "@/lib/seo/reports/types";
import type { ReportsRunsApi } from "./api-types";
import {
  canOfferSend,
  formatPdfSize,
  formatRunPeriod,
  isSummaryEditable,
  productionText,
  readableError,
  sendBlockReason,
  sentText,
  sortRuns,
  summaryCounter,
  upsertRun,
  validateSummaryText,
} from "./runs-logic";

/** Jeton et icône par statut ; le libellé texte accompagne toujours la pastille. */
const STATUS_BADGE: Record<ReportRunStatus, { variant: "secondary" | "info" | "success" | "urgent"; icon: LucideIcon }> = {
  DRAFT: { variant: "secondary", icon: FileText },
  READY: { variant: "info", icon: FileCheck },
  SENT: { variant: "success", icon: CheckCircle2 },
  FAILED: { variant: "urgent", icon: CircleAlert },
};

/** Un rapport produit : période, statut, dates, PDF, résumé modifiable, envoi manuel. */
export function RunCard({ report, run, api, onChange }: { report: SeoReportDto; run: SeoReportRunDto; api: ReportsRunsApi; onChange: (run: SeoReportRunDto) => void }) {
  const summaryId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useActionLock();
  const sendShown = useShownRef(sendOpen);

  const editable = isSummaryEditable(run.status);
  const blocked = sendBlockReason(report, run);
  const pdfSize = formatPdfSize(run.pdfBytes);
  const sent = sentText(run);
  const draftProblem = validateSummaryText(draft);
  const periodText = formatRunPeriod(run.periodStart, run.periodEnd);
  const { variant: statusVariant, icon: StatusIcon } = STATUS_BADGE[run.status];

  function startEdit() {
    setDraft(run.summary ?? "");
    setSummaryError(null);
    setNotice(null);
    setEditing(true);
  }

  async function saveSummary() {
    if (saving) return;
    if (draftProblem) {
      setSummaryError(draftProblem);
      return;
    }
    if (!lock.acquire("resume")) return;
    setSaving(true);
    setSummaryError(null);
    try {
      const updated = await api.updateRunSummary(report.id, run.id, draft.trim());
      onChange(updated);
      setEditing(false);
      setNotice("Résumé enregistré.");
    } catch (e) {
      setSummaryError(messageEchec(e, "Le résumé n'a pas pu être enregistré."));
    } finally {
      lock.release("resume");
      setSaving(false);
    }
  }

  async function confirmSend() {
    // Le garde bloque le double envoi, même si la confirmation est validée deux fois de suite.
    if (sending || blocked || !lock.acquire("envoi")) return;
    setSending(true);
    setSendError(null);
    try {
      const updated = await api.sendRun(report.id, run.id);
      onChange(updated);
      setSendOpen(false);
      setNotice("Rapport envoyé.");
    } catch (e) {
      const message = readableError(messageEchec(e, "Le rapport n'a pas pu être envoyé."));
      if (sendShown.current) setSendError(message);
      else toast.error(`Rapport ${periodText} : ${message}`);
    } finally {
      lock.release("envoi");
      setSending(false);
    }
  }

  return (
    <li className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4" data-run-id={run.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-medium">Rapport {periodText}</h3>
        <Badge variant={statusVariant}>
          <StatusIcon aria-hidden />
          {REPORT_RUN_STATUS_LABELS[run.status]}
        </Badge>
      </div>

      <p className="text-sm text-muted-foreground">
        {productionText(run)}
        {sent ? ` · ${sent}` : ""}
        {run.hasPdf && pdfSize ? ` · PDF de ${pdfSize}` : ""}
      </p>

      {run.status === "FAILED" && run.error && (
        <p role="note" className="flex items-start gap-2 break-words rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{readableError(run.error)}</span>
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor={editing ? summaryId : undefined} className="text-xs uppercase tracking-wide text-muted-foreground">
          Résumé
        </Label>
        {editing ? (
          <div className="space-y-2">
            <Textarea
              id={summaryId}
              value={draft}
              rows={6}
              maxLength={SUMMARY_MAX_CHARS}
              aria-invalid={draftProblem !== null && draft !== ""}
              onChange={(e) => {
                setDraft(e.target.value);
                setSummaryError(null);
              }}
            />
            <p className="text-xs text-muted-foreground">{summaryCounter(draft)} caractères</p>
            {summaryError && (
              <p role="alert" className="text-sm text-destructive">
                {summaryError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={saving || draftProblem !== null} onClick={() => void saveSummary()}>
                {saving ? "Enregistrement…" : "Enregistrer"}
              </Button>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setEditing(false)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : (
          <>
            {run.summary ? (
              // Texte brut : React l'échappe, les retours à la ligne sont conservés.
              <div className="max-w-[75ch] whitespace-pre-line break-words text-sm leading-7">{run.summary}</div>
            ) : (
              <p className="text-sm text-muted-foreground">Aucun résumé (l&apos;IA n&apos;était pas disponible).</p>
            )}
            {run.summaryEditedAt && <p className="text-xs text-muted-foreground">Résumé modifié à la main.</p>}
            {editable ? (
              <Button type="button" variant="outline" size="sm" aria-label={`${run.summary ? "Modifier" : "Écrire"} le résumé du rapport ${periodText}`} onClick={startEdit}>
                {run.summary ? "Modifier le résumé" : "Écrire un résumé"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Le résumé n&apos;est plus modifiable : le rapport est envoyé.</p>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {run.hasPdf ? (
          <a
            href={api.pdfHref(report.id, run.id)}
            download
            aria-label={`Télécharger le PDF du rapport ${periodText}`}
            className={cn(buttonVariants({ variant: "outline" }), "pointer-coarse:min-h-11")}
          >
            Télécharger le PDF
          </a>
        ) : (
          <span className="text-sm text-muted-foreground">Pas de PDF</span>
        )}
        {canOfferSend(run.status) && (
          <Button type="button" variant="outline" aria-label={`Envoyer le rapport ${periodText}`} disabled={blocked !== null} loading={sending} onClick={() => {
            setSendError(null);
            setSendOpen(true);
          }}>
            Envoyer
          </Button>
        )}
      </div>
      {canOfferSend(run.status) && blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}

      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}

      <Dialog
        open={sendOpen}
        onOpenChange={setSendOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Envoyer ce rapport ?</DialogTitle>
            <DialogDescription>Le rapport part par e-mail, avec le PDF en pièce jointe. Cette action ne peut pas être annulée.</DialogDescription>
          </DialogHeader>
          <p className="break-words text-sm">
            « {report.name} », rapport {periodText}.
          </p>
          <div className="space-y-1 text-sm">
            <p className="font-medium">Destinataires ({report.recipients.length})</p>
            <ul className="space-y-0.5">
              {report.recipients.map((address) => (
                <li key={address} className="break-all text-muted-foreground">
                  {address}
                </li>
              ))}
            </ul>
          </div>
          {sendError && (
            <p role="alert" className="text-sm text-destructive">
              {sendError}
            </p>
          )}
          <SendingNote active={sending} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSendOpen(false)}>
              {exitLabel(sending)}
            </Button>
            <Button type="button" disabled={sending || blocked !== null} onClick={() => void confirmSend()}>
              {sending ? "Envoi…" : "Confirmer l'envoi"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; runs: SeoReportRunDto[] };

/** Historique des rapports produits d'un rapport, avec production à la demande. */
export function RunsHistory({ report, api }: { report: SeoReportDto; api: ReportsRunsApi }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [producing, setProducing] = useState(false);
  const [produceError, setProduceError] = useState<string | null>(null);
  const [produced, setProduced] = useState(false);
  const [filter, setFilter] = useState<"ALL" | ReportRunStatus>("ALL");
  const lock = useActionLock();

  useEffect(() => {
    let active = true;
    api
      .listRuns(report.id)
      .then((runs) => {
        if (active) setLoad({ state: "ready", runs: sortRuns(runs) });
      })
      .catch((e: unknown) => {
        if (!active || isAbortError(e)) return;
        setLoad({ state: "error", message: messageEchec(e, "L'historique n'a pas pu être chargé.") });
      });
    return () => {
      active = false;
    };
  }, [api, report.id, attempt]);

  function replace(run: SeoReportRunDto) {
    setLoad((current) => (current.state === "ready" ? { state: "ready", runs: upsertRun(current.runs, run) } : current));
  }

  async function produce() {
    if (producing || !lock.acquire()) return;
    setProducing(true);
    setProduceError(null);
    setProduced(false);
    try {
      replace(await api.produceRun(report.id));
      setProduced(true);
    } catch (e) {
      setProduceError(messageEchec(e, "Le rapport n'a pas pu être produit."));
    } finally {
      lock.release();
      setProducing(false);
    }
  }

  return (
    <section className="min-w-0 space-y-3">
      <SectionHeader
        as="h2"
        title="Rapports produits"
        description="Chaque rapport produit garde son résumé et son PDF. Vous pouvez corriger le résumé puis envoyer le rapport à la main."
        actions={
          <Button type="button" disabled={producing || load.state === "loading"} onClick={() => void produce()}>
            {producing ? "Production…" : "Produire maintenant"}
          </Button>
        }
      />
      <p className="text-sm text-muted-foreground">« Produire maintenant » crée le PDF et son résumé sans rien envoyer : l&apos;envoi se fait ensuite, rapport par rapport.</p>
      {produced && (
        <p role="status" className="text-sm text-success">
          Rapport produit.
        </p>
      )}
      {produceError && (
        <Alert variant="error" role="alert">
          {readableError(produceError)}
        </Alert>
      )}

      {load.state === "loading" && (
        <div role="status" aria-busy="true" className="space-y-3">
          <span className="sr-only">Chargement de l&apos;historique…</span>
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      )}
      {load.state === "error" && (
        <ErrorState
          title="L'historique n'est pas affiché"
          description={load.message}
          onRetry={() => {
            setLoad({ state: "loading" });
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {load.state === "ready" &&
        (load.runs.length === 0 ? (
          <EmptyState bordered icon={<FileText />} title="Aucun rapport produit pour l'instant" description="Cliquez sur Produire maintenant ou attendez la prochaine échéance." />
        ) : (
          <div className="space-y-3">
            {load.runs.length > 1 && (
              <div role="group" aria-label="Filtrer par statut" className="flex flex-wrap gap-2">
                {(["ALL", "DRAFT", "READY", "SENT", "FAILED"] as const).map((value) => {
                  const count = value === "ALL" ? load.runs.length : load.runs.filter((r) => r.status === value).length;
                  if (value !== "ALL" && count === 0) return null;
                  return (
                    <Button key={value} type="button" size="sm" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                      {filter === value && <Check aria-hidden />}
                      {value === "ALL" ? "Tous" : REPORT_RUN_STATUS_LABELS[value]} ({count})
                    </Button>
                  );
                })}
              </div>
            )}
            {(() => {
              const shown = filter === "ALL" ? load.runs : load.runs.filter((r) => r.status === filter);
              return shown.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun rapport avec ce statut. Choisissez « Tous » pour tout afficher.</p>
              ) : (
                <ul className="space-y-3">
                  {shown.map((run) => (
                    <RunCard key={run.id} report={report} run={run} api={api} onChange={replace} />
                  ))}
                </ul>
              );
            })()}
          </div>
        ))}
    </section>
  );
}

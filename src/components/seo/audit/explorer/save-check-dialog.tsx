"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import { AUDIT_REPORT_IDS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { SeverityBadge } from "../severity-badge";
import {
  CHECK_NAME_MAX,
  DEFAULT_SEVERITY,
  REPORT_OPTIONS,
  SEVERITY_OPTIONS,
  buildCreateBody,
  buildPreviewBody,
  checksHref,
  createUrl,
  describeFilter,
  disabledReason,
  nameCounter,
  previewMessage,
  previewUrl,
  readPreviewResponse,
  saveErrorMessage,
  validateCheckName,
} from "./save-check-logic";

type PreviewState = { status: "loading" } | { status: "ready"; count: number } | { status: "error"; message: string };

/** Bouton « Enregistrer comme contrôle » : ouvre la boîte de dialogue (aperçu, nom, niveau, rapport). */
export function SaveCheckButton({ siteId, filter, auditId, disabled }: { siteId: string; filter: FilterGroup | null; auditId: string | null; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const reason = disabledReason(filter, auditId);
  const inactive = Boolean(disabled) || reason !== null;
  const hint = reason ?? "Enregistre ce filtre comme contrôle évalué à chaque audit.";
  return (
    <>
      <Button type="button" variant="outline" className="pointer-coarse:min-h-10" disabled={inactive} title={hint} onClick={() => setOpen(true)}>
        <Save aria-hidden />
        Enregistrer comme contrôle
      </Button>
      {inactive && reason ? <span className="sr-only">{reason}</span> : null}
      {open && filter ? <SaveCheckDialog siteId={siteId} filter={filter} auditId={auditId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SaveCheckDialog({ siteId, filter, auditId, onClose }: { siteId: string; filter: FilterGroup; auditId: string | null; onClose: () => void }) {
  const router = useRouter();
  const nameId = useId();
  const severityId = useId();
  const reportId = useId();
  const nameErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const [name, setName] = useState("");
  const [severity, setSeverity] = useState<AuditSeverity>(DEFAULT_SEVERITY);
  const [report, setReport] = useState<AuditReportId | "">("");
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Aperçu du nombre de pages concernées, annulé à la fermeture ou à une nouvelle tentative.
  useEffect(() => {
    const ctrl = new AbortController();
    api<unknown>(previewUrl(siteId, auditId), { method: "POST", body: buildPreviewBody(filter), signal: ctrl.signal })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        const count = readPreviewResponse(data);
        setPreview(count === null ? { status: "error", message: "La réponse de l'aperçu est illisible." } : { status: "ready", count });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setPreview({ status: "error", message: saveErrorMessage(err, "Le nombre de pages concernées n'a pas pu être calculé.") });
      });
    return () => ctrl.abort();
  }, [siteId, auditId, filter, attempt]);

  async function save() {
    if (sending.current) return;
    const checked = validateCheckName(name);
    if (!checked.ok) {
      setNameError(checked.error);
      nameRef.current?.focus();
      return;
    }
    setNameError(null);
    setServerError(null);
    sending.current = true;
    setBusy(true);
    try {
      await api<unknown>(createUrl(siteId), { method: "POST", body: buildCreateBody({ name: checked.name, severity, report, filter }) });
      toast.success("Contrôle enregistré : recalcul de l'audit en cours", {
        action: { label: "Voir les contrôles personnalisés", onClick: () => router.push(checksHref(siteId)) },
      });
      onClose();
      router.refresh();
    } catch (err) {
      setServerError(saveErrorMessage(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" initialFocus={nameRef}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          noValidate
        >
          <DialogHeader>
            <DialogTitle>Enregistrer comme contrôle</DialogTitle>
            <DialogDescription>Le contrôle sera évalué à chaque audit ; ses pages apparaîtront dans l’écran Problèmes.</DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
            <p className="text-xs text-muted-foreground">Filtre</p>
            <p className="mt-0.5 break-words">{describeFilter(filter)}</p>
          </div>

          <div aria-live="polite" className="text-sm">
            {preview.status === "loading" ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Calcul du nombre de pages concernées…
              </p>
            ) : preview.status === "error" ? (
              <p role="alert" className="text-destructive">
                {preview.message}{" "}
                <button
                  type="button"
                  className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-10"
                  onClick={() => {
                    setPreview({ status: "loading" });
                    setAttempt((a) => a + 1);
                  }}
                >
                  Réessayer
                </button>
              </p>
            ) : (
              <p>{previewMessage(preview.count)}</p>
            )}
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor={nameId} className="text-sm font-medium">
                Nom du contrôle
              </label>
              <span className="text-xs text-muted-foreground tabular-nums">{nameCounter(name)}</span>
            </div>
            <Input
              id={nameId}
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={CHECK_NAME_MAX + 20}
              required
              aria-required="true"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? nameErrorId : undefined}
              placeholder="Ex. Pages en erreur non indexables"
              autoComplete="off"
              disabled={busy}
            />
            {nameError ? (
              <p id={nameErrorId} role="alert" className="text-xs text-destructive">
                {nameError}
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label htmlFor={severityId} className="text-sm font-medium">
                Niveau
              </label>
              <NativeSelect id={severityId} value={severity} onChange={(e) => setSeverity(e.target.value as AuditSeverity)} disabled={busy}>
                {SEVERITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-xs text-muted-foreground">
                Aperçu : <SeverityBadge severity={severity} />
              </span>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={reportId} className="text-sm font-medium">
                Rapport d’accueil
              </label>
              <NativeSelect
                id={reportId}
                value={report}
                onChange={(e) => setReport((AUDIT_REPORT_IDS as readonly string[]).includes(e.target.value) ? (e.target.value as AuditReportId) : "")}
                disabled={busy}
              >
                {REPORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          {serverError ? (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {serverError}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" className="pointer-coarse:min-h-10" onClick={onClose} disabled={busy}>
              Annuler
            </Button>
            <Button type="submit" className="pointer-coarse:min-h-10" disabled={busy} aria-busy={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {busy ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

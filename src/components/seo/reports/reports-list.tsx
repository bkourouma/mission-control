"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { REPORT_SCHEDULE_LABELS, REPORT_TEMPLATE_LABELS, type SeoReportDto } from "@/lib/seo/reports/types";
import type { ReportsCrudApi, ReportsScreenContext } from "./api-types";
import {
  QUOTA_REACHED_TEXT,
  TEMPLATE_CHOICES,
  autoSendLabel,
  blocksLabel,
  canCreateMore,
  editName,
  formatDueAt,
  initialCreateDraft,
  quotaLabel,
  recipientsLabel,
  selectTemplate,
  validateCreate,
} from "./reports-list-logic";

/** Message affichable d'une erreur d'accès : celui du serveur (français), sinon un texte générique. */
function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Liste des rapports du site, création à partir d'un modèle et suppression avec confirmation. */
export function ReportsList({ context, api }: { context: ReportsScreenContext; api: ReportsCrudApi }) {
  const [reports, setReports] = useState<SeoReportDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .listReports()
      .then((list) => {
        if (!active) return;
        setReports(list);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!active || isAbortError(e)) return;
        setError(messageOf(e, "Les rapports n'ont pas pu être chargés."));
      });
    return () => {
      active = false;
    };
  }, [api, attempt]);

  const retry = useCallback(() => {
    setError(null);
    setReports(null);
    setAttempt((n) => n + 1);
  }, []);

  const count = reports?.length ?? 0;

  return (
    <div className="space-y-4">
      <Panel
        title="Vos rapports"
        description="Chaque rapport est produit à son rythme, puis envoyé automatiquement ou après votre validation."
        actions={reports ? <p className="text-sm tabular-nums text-muted-foreground">{quotaLabel(count)}</p> : undefined}
      >
        {error ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <Button type="button" variant="outline" onClick={retry}>
              Réessayer
            </Button>
          </div>
        ) : reports === null ? (
          <div role="status" aria-busy="true" aria-label="Chargement des rapports" className="space-y-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : reports.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            Aucun rapport pour l&apos;instant. Choisissez un modèle ci-dessous : il sera prêt en un clic, et vous pourrez le modifier ensuite.
          </p>
        ) : (
          <ul className="space-y-3">
            {reports.map((report) => (
              <ReportRow
                key={report.id}
                report={report}
                siteId={context.siteId}
                api={api}
                onDeleted={(id) => setReports((cur) => (cur ? cur.filter((r) => r.id !== id) : cur))}
              />
            ))}
          </ul>
        )}
      </Panel>

      <NewReport siteId={context.siteId} api={api} count={count} loaded={reports !== null} />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{children}</dd>
    </div>
  );
}

/** Un rapport : carte empilée sur téléphone, grille de faits sur écran large. */
export function ReportRow({ report, siteId, api, onDeleted }: { report: SeoReportDto; siteId: string; api: ReportsCrudApi; onDeleted: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteReport(report.id);
      setConfirming(false);
      onDeleted(report.id);
    } catch (e) {
      setError(messageOf(e, "Le rapport n'a pas pu être supprimé."));
    } finally {
      setBusy(false);
    }
  }

  const reportHref = `/seo/${encodeURIComponent(siteId)}/rapports/${encodeURIComponent(report.id)}`;

  return (
    <li className="min-w-0 rounded-lg border border-border bg-background/40 p-3 sm:p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <h3 className="min-w-0 text-base font-medium">
          <Link href={reportHref} className="break-words underline underline-offset-4 decoration-muted-foreground/50 hover:decoration-foreground focus-visible:decoration-foreground">
            {report.name}
          </Link>
        </h3>
        <div className="flex flex-wrap gap-2 self-start">
          <Link href={reportHref} className={cn(buttonVariants({ variant: "default", size: "sm" }))}>
            Ouvrir<span className="sr-only"> le rapport « {report.name} »</span>
          </Link>
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Supprimer<span className="sr-only"> le rapport « {report.name} »</span>
          </Button>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Fact label="Modèle">{REPORT_TEMPLATE_LABELS[report.template]}</Fact>
        <Fact label="Rythme">{REPORT_SCHEDULE_LABELS[report.schedule]}</Fact>
        <Fact label="Prochaine échéance">{formatDueAt(report.nextDueAt)}</Fact>
        <Fact label="Contenu">{blocksLabel(report.blocks.length)}</Fact>
        <Fact label="Destinataires">{recipientsLabel(report.recipients.length)}</Fact>
        <Fact label="Envoi automatique">{autoSendLabel(report.autoSend)}</Fact>
      </dl>

      <Dialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer ce rapport ?</DialogTitle>
            <DialogDescription>
              « {report.name} » et tous les rapports déjà produits à partir de lui seront supprimés. Cette action est définitive.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Annuler
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? "Suppression…" : "Supprimer définitivement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

/** Bloc « Nouveau rapport » : choix du modèle, nom, création puis ouverture du rapport. */
function NewReport({ siteId, api, count, loaded }: { siteId: string; api: ReportsCrudApi; count: number; loaded: boolean }) {
  const router = useRouter();
  const nameId = useId();
  const groupId = useId();
  const [draft, setDraft] = useState(initialCreateDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = canCreateMore(count);

  async function create() {
    const check = validateCreate(draft);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReport(check.input);
      router.push(`/seo/${siteId}/rapports/${created.id}`);
    } catch (e) {
      setError(messageOf(e, "Le rapport n'a pas pu être créé."));
      setBusy(false);
    }
  }

  return (
    <Panel title="Nouveau rapport" description="Partez d'un modèle prêt à l'emploi ou d'un rapport vide.">
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (allowed && !busy) void create();
        }}
      >
        <div role="group" aria-labelledby={groupId}>
          <p id={groupId} className="mb-2 text-sm font-medium">
            Modèle
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {TEMPLATE_CHOICES.map((choice) => {
              const selected = draft.template === choice.id;
              return (
                <li key={choice.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setDraft((d) => selectTemplate(d, choice.id))}
                    className={cn(
                      "flex h-full min-h-11 w-full flex-col gap-1 rounded-lg border p-3 text-left outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                      selected ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/50",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 text-sm font-medium">
                      <span className="min-w-0 break-words">{choice.name}</span>
                      {selected && <span className="shrink-0 text-xs text-primary">Choisi</span>}
                    </span>
                    <span className="break-words text-xs text-muted-foreground">{choice.description}</span>
                    <span className="text-xs text-muted-foreground">Rythme proposé : {choice.scheduleText}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="space-y-1.5 sm:max-w-md">
          <Label htmlFor={nameId}>Nom</Label>
          <Input
            id={nameId}
            value={draft.name}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setDraft((d) => editName(d, e.target.value))}
            className="pointer-coarse:h-10"
          />
          <p className="text-xs text-muted-foreground">1 à 120 caractères.</p>
        </div>

        {loaded && !allowed && (
          <p role="note" className="text-sm text-muted-foreground">
            {QUOTA_REACHED_TEXT}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !allowed} className="pointer-coarse:h-10">
          {busy ? "Création…" : "Créer le rapport"}
        </Button>
      </form>
    </Panel>
  );
}

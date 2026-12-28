"use client";

import { Ellipsis, FileText, Loader2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { useActionLock, useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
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
        setError(messageEchec(e, "Les rapports n'ont pas pu être chargés."));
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
    <div className="space-y-8">
      <section className="min-w-0 space-y-3">
        <SectionHeader
          as="h2"
          title="Vos rapports"
          description="Chaque rapport est produit à son rythme, puis envoyé automatiquement ou après votre validation."
          actions={
            reports ? (
              <>
                <p className="text-sm tabular-nums text-muted-foreground">{quotaLabel(count)}</p>
                {count > 0 && canCreateMore(count) && (
                  <a href="#nouveau-rapport" className={buttonVariants({ variant: "outline" })}>
                    Nouveau rapport
                  </a>
                )}
              </>
            ) : undefined
          }
        />
        {error ? (
          <ErrorState title="Les rapports ne sont pas affichés" description={error} onRetry={retry} />
        ) : reports === null ? (
          <div role="status" aria-busy="true" aria-label="Chargement des rapports" className="space-y-3">
            <Skeleton className="h-40 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        ) : reports.length === 0 ? (
          <EmptyState
            bordered
            icon={<FileText />}
            title="Aucun rapport pour l'instant"
            description="Un rapport rassemble vos chiffres dans un PDF à envoyer à vos clients ou à votre équipe. Choisissez un modèle : il sera prêt en un clic, et vous pourrez le modifier ensuite."
            action={
              <a href="#nouveau-rapport" className={buttonVariants({ variant: "outline" })}>
                Choisir un modèle
              </a>
            }
          />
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
      </section>

      <div id="nouveau-rapport" className="scroll-mt-4">
        <NewReport siteId={context.siteId} api={api} count={count} loaded={reports !== null} />
      </div>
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
  const lock = useActionLock();
  const shown = useShownRef(confirming);

  async function remove() {
    if (!lock.acquire()) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteReport(report.id);
      setConfirming(false);
      onDeleted(report.id);
      toast.success("Rapport supprimé.");
    } catch (e) {
      const message = messageEchec(e, "Le rapport n'a pas pu être supprimé.");
      if (shown.current) setError(message);
      else toast.error(`« ${report.name} » : ${message}`);
    } finally {
      lock.release();
      setBusy(false);
    }
  }

  const reportHref = `/seo/${encodeURIComponent(siteId)}/rapports/${encodeURIComponent(report.id)}`;

  return (
    <li className="min-w-0 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-base font-medium">
          <Link href={reportHref} className="break-words underline underline-offset-4 decoration-muted-foreground/50 hover:decoration-foreground focus-visible:decoration-foreground">
            {report.name}
          </Link>
        </h3>
        <div className="flex shrink-0 items-center gap-2">
          <Link href={reportHref} className={cn(buttonVariants({ variant: "outline" }), "pointer-coarse:min-h-11")}>
            Ouvrir<span className="sr-only"> le rapport « {report.name} »</span>
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon" aria-label={`Plus d'actions pour le rapport « ${report.name} »`} />}>
              <Ellipsis aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem variant="destructive" onClick={() => {
                  setError(null);
                  setConfirming(true);
                }}>
                <Trash2 aria-hidden />
                Supprimer
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        <Fact label="Modèle">{REPORT_TEMPLATE_LABELS[report.template]}</Fact>
        <Fact label="Rythme">{REPORT_SCHEDULE_LABELS[report.schedule]}</Fact>
        <Fact label="Prochaine échéance">{formatDueAt(report.nextDueAt)}</Fact>
        <Fact label="Contenu">{blocksLabel(report.blocks.length)}</Fact>
        <Fact label="Destinataires">{recipientsLabel(report.recipients.length)}</Fact>
        <Fact label="Envoi automatique">{autoSendLabel(report.autoSend)}</Fact>
      </dl>

      {/* Visible une fois la boîte fermée pendant l'envoi ; dedans, la boîte le dit déjà. */}
      {busy && !confirming && (
        <p role="status" className="mt-3 flex items-center gap-1.5 text-sm font-medium">
          <Loader2 aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
          Suppression…
        </p>
      )}

      <Dialog open={confirming} onOpenChange={setConfirming}>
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
          <SendingNote active={busy} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              {exitLabel(busy)}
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
  const lock = useActionLock();

  async function create() {
    const check = validateCreate(draft);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    if (!lock.acquire()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReport(check.input);
      router.push(`/seo/${siteId}/rapports/${created.id}`);
    } catch (e) {
      setError(messageEchec(e, "Le rapport n'a pas pu être créé."));
      setBusy(false);
      lock.release(); // en cas de succès le verrou reste pris : on ouvre le rapport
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
        <Button type="submit" disabled={busy || !allowed}>
          {busy ? "Création…" : "Créer le rapport"}
        </Button>
      </form>
    </Panel>
  );
}

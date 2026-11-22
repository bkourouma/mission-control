"use client";

import { useEffect, useRef } from "react";
import { CheckCircle2, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { AttentePanel } from "./attente-panel";
import { ApplyDialog, DismissDialog } from "./apply-dialog";
import { CreateBlogTaskDialog } from "./create-blog-task-dialog";
import { DetailPanel } from "./detail-panel";
import { FiltersBar } from "./filters-bar";
import { hasActiveFilters } from "./logic";
import { PassHeader } from "./pass-header";
import { ReadyToMergeSection } from "./ready-to-merge-section";
import { RecommendationList } from "./recommendation-list";
import { StatusCounters } from "./status-counters";
import type { InboxFilters } from "./types";
import { useInbox } from "./use-inbox";

/** Écran « Superviseur » : en-tête de passage, section « Prêt à fusionner », compteurs, filtres, liste, détail et confirmations. */
export function InboxScreen({ initialFilters }: { initialFilters: InboxFilters }) {
  const inbox = useInbox(initialFilters);
  const { dialog, listFocusNonce, selectedId } = inbox;
  const listTitleRef = useRef<HTMLHeadingElement>(null);

  // Après une action réussie dont la carte a quitté la liste, le focus passe au titre de la liste (jamais depuis le panneau de détail).
  useEffect(() => {
    if (listFocusNonce > 0 && selectedId === null) listTitleRef.current?.focus();
  }, [listFocusNonce, selectedId]);

  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <PassHeader
        status={inbox.passStatus}
        statusError={inbox.passError}
        relaunching={inbox.relaunching}
        relaunchError={inbox.relaunchError}
        onRelaunch={() => void inbox.relaunch()}
        onAddBlog={inbox.openBlogDialog}
      />

      <AttentePanel attente={inbox.attente} error={inbox.attenteError} />

      <CreateBlogTaskDialog
        attente={inbox.attente}
        open={inbox.blogDialogOpen}
        defaultSiteId={inbox.filters.site || undefined}
        onClose={inbox.closeBlogDialog}
        onCreated={inbox.onBlogTasksCreated}
        onSubmitFailed={inbox.reload}
      />

      {inbox.notice && (
        <div
          role={inbox.notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 rounded-xl border px-4 py-3 text-sm",
            inbox.notice.tone === "error" ? "border-urgent/40 bg-urgent/5" : "border-ok/40 bg-ok/5",
          )}
        >
          {inbox.notice.tone === "error" ? (
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
          ) : (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
          )}
          <p className="min-w-0 flex-1">{inbox.notice.text}</p>
          <button
            type="button"
            onClick={inbox.dismissNotice}
            aria-label="Fermer ce message"
            className="-m-1.5 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}

      <ReadyToMergeSection items={inbox.ready} onOpenDetail={inbox.openDetail} />

      <StatusCounters counts={inbox.counts} active={inbox.filters.stage} onSelect={(stage) => inbox.changeFilters({ stage, status: "" })} />

      <FiltersBar filters={inbox.filters} sites={inbox.sites} onChange={inbox.changeFilters} onReset={inbox.resetFilters} />

      <h2 ref={listTitleRef} tabIndex={-1} className="sr-only outline-none">
        Recommandations
      </h2>
      <RecommendationList
        items={inbox.items}
        attente={inbox.attente}
        total={inbox.total}
        loading={inbox.loading}
        error={inbox.listError}
        busyIds={inbox.busyIds}
        selectedId={inbox.selectedId}
        filtered={hasActiveFilters(inbox.filters)}
        onSelect={inbox.openDetail}
        onApply={inbox.askApply}
        onDismiss={inbox.askDismiss}
        onReopen={(rec) => void inbox.reopen(rec)}
        onDone={(rec) => void inbox.markDone(rec)}
        hasMore={inbox.hasMore}
        loadingMore={false}
        onLoadMore={inbox.loadMore}
        onRetry={inbox.retry}
      />
      {inbox.capped && (
        <p className="text-center text-sm text-muted-foreground">
          Les 200 premières recommandations sont affichées : affinez les filtres (site, statut, priorité…) pour voir les autres.
        </p>
      )}

      <ApplyDialog
        rec={dialog?.type === "apply" ? dialog.rec : null}
        busy={Boolean(dialog?.busy)}
        error={dialog?.type === "apply" ? dialog.error : null}
        onConfirm={() => void inbox.confirmDialog()}
        onCancel={inbox.cancelDialog}
      />
      <DismissDialog
        rec={dialog?.type === "dismiss" ? dialog.rec : null}
        busy={Boolean(dialog?.busy)}
        error={dialog?.type === "dismiss" ? dialog.error : null}
        reason={dialog?.type === "dismiss" ? dialog.reason : ""}
        onReasonChange={inbox.setDismissReason}
        onConfirm={() => void inbox.confirmDialog()}
        onCancel={inbox.cancelDialog}
      />

      <DetailPanel
        open={inbox.selectedId !== null}
        detail={inbox.detail.data}
        loading={inbox.detail.loading}
        error={inbox.detail.error}
        busy={inbox.mutating}
        onClose={inbox.closeDetail}
        onApply={inbox.askApply}
        onDismiss={inbox.askDismiss}
        onReopen={(rec) => void inbox.reopen(rec)}
        onDone={(rec) => void inbox.markDone(rec)}
        onRetry={() => (inbox.selectedId ? inbox.openDetail(inbox.selectedId) : undefined)}
      />
    </div>
  );
}

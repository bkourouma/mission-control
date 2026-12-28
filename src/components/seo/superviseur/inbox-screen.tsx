"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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

/** Onglet « Recommandations » : passage, « Prêt à fusionner », compteurs, attente, filtres, liste, détail et confirmations. Titre et marges : coquille. */
export function InboxScreen({ initialFilters }: { initialFilters: InboxFilters }) {
  const inbox = useInbox(initialFilters);
  const { dialog, listFocusNonce, selectedId } = inbox;
  const listTitleRef = useRef<HTMLHeadingElement>(null);

  // Après une action réussie dont la carte a quitté la liste, le focus passe au titre de la liste (jamais depuis le panneau de détail).
  useEffect(() => {
    if (listFocusNonce > 0 && selectedId === null) listTitleRef.current?.focus();
  }, [listFocusNonce, selectedId]);

  return (
    <div className="min-w-0 space-y-6">
      <PassHeader
        status={inbox.passStatus}
        statusError={inbox.passError}
        relaunching={inbox.relaunching}
        relaunchError={inbox.relaunchError}
        onRelaunch={() => void inbox.relaunch()}
        onAddBlog={inbox.openBlogDialog}
      />

      <CreateBlogTaskDialog
        attente={inbox.attente}
        open={inbox.blogDialogOpen}
        defaultSiteId={inbox.filters.site || undefined}
        onClose={inbox.closeBlogDialog}
        onCreated={inbox.onBlogTasksCreated}
      />

      {inbox.notice && (
        <Alert
          variant={inbox.notice.tone === "error" ? "error" : "success"}
          action={
            <Button type="button" variant="ghost" size="icon" aria-label="Fermer ce message" onClick={inbox.dismissNotice}>
              <X aria-hidden />
            </Button>
          }
        >
          {inbox.notice.text}
        </Alert>
      )}

      <ReadyToMergeSection items={inbox.ready} onOpenDetail={inbox.openDetail} />

      <StatusCounters counts={inbox.counts} active={inbox.filters.stage} onSelect={(stage) => inbox.changeFilters({ stage, status: "" })} />

      <AttentePanel attente={inbox.attente} error={inbox.attenteError} />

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
        onReset={inbox.resetFilters}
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
        busy={inbox.selectedId !== null && inbox.busyIds.has(inbox.selectedId)}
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

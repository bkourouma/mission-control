"use client";

import { useId } from "react";
import { Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OriginalityReport, RewriteQuoteView } from "@/lib/seo/originality/types";
import { cn } from "@/lib/utils";
import { ErrorNotice } from "../stale-notice";
import { candidateIndexes, displayNumber, globalRewriteLabel, missingProposalsNotice, passagesLabel, reviewSummary, rewriteConfirmLabel, rewriteCostText, rewriteQuoteText, type ReviewItem } from "./rewrite-logic";
import { useRewrite } from "./rewrite-provider";

/** Carte de devis : l'utilisateur confirme ou annule avant tout appel payant. */
export function RewriteQuoteCard({
  quote,
  notice,
  loading,
  onConfirm,
  onCancel,
}: {
  quote: RewriteQuoteView | null;
  notice?: string;
  loading: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const notices = notice ? (
    <p role="status" className="break-words rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-500">
      {notice}
    </p>
  ) : null;
  if (loading || !quote) {
    return (
      <div className="min-w-0 space-y-2">
        {notices}
        <p role="status" className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-muted-foreground">
          Calcul du devis…
        </p>
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:min-h-10">
          Annuler
        </Button>
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border bg-card px-3 py-3 text-sm">
      {notices}
      <p className="break-words">{rewriteQuoteText(quote)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} className="pointer-coarse:min-h-10">
          {rewriteConfirmLabel(quote)}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:min-h-10">
          Annuler
        </Button>
      </div>
    </div>
  );
}

/** État d'exécution : annoncé poliment aux lecteurs d'écran. */
export function RewriteRunning({ count }: { count: number }) {
  return (
    <p aria-live="polite" role="status" className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-muted-foreground">
      <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
      <span className="break-words">Réécriture en cours… ({passagesLabel(count)})</span>
    </p>
  );
}

/** Texte tiers : toujours affiché comme TEXTE (React l'échappe), jamais comme HTML. */
function TextBlock({ label, tone, children }: { label: string; tone: "before" | "after"; children: string }) {
  return (
    <div className={cn("min-w-0 rounded-md border px-3 py-2", tone === "before" ? "border-border bg-muted/40" : "border-primary/40 bg-primary/5")}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{children}</p>
    </div>
  );
}

function ReviewCard({
  item,
  number,
  applyDisabled,
  onAccept,
  onReject,
}: {
  item: ReviewItem;
  number: number | null;
  applyDisabled: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const { proposal, status, failure } = item;
  const label = number !== null ? `n° ${number}` : "";
  const titleId = useId();
  const pending = status === "pending";
  return (
    <li className="min-w-0">
      <section aria-labelledby={titleId} className="min-w-0 space-y-2 rounded-lg border border-border bg-card px-3 py-3">
        <h4 id={titleId} className="text-sm font-medium">
          Passage {label}
        </h4>
        <TextBlock label="Avant" tone="before">
          {proposal.original}
        </TextBlock>
        <TextBlock label="Après" tone="after">
          {proposal.rewritten}
        </TextBlock>
        {proposal.note && <p className="break-words text-xs text-muted-foreground">{proposal.note}</p>}
        {proposal.stillCopied && (
          <p role="status" className="break-words rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-500">
            Cette proposition reprend encore au moins 8 mots consécutifs de la source : retouchez-la après l&apos;avoir acceptée, ou refusez-la.
          </p>
        )}
        {failure && (
          <p role="alert" className="break-words rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {failure}
          </p>
        )}
        {pending ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onAccept} disabled={applyDisabled} aria-label={`Accepter la proposition du passage ${label}`} className="pointer-coarse:min-h-10">
              <Check aria-hidden /> Accepter
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onReject} aria-label={`Refuser la proposition du passage ${label}`} className="pointer-coarse:min-h-10">
              <X aria-hidden /> Refuser
            </Button>
          </div>
        ) : (
          <p className={cn("text-sm font-medium", status === "accepted" ? "text-ok" : "text-muted-foreground")}>
            {status === "accepted" ? "Appliquée au texte." : "Refusée."}
          </p>
        )}
        {pending && !applyDisabled && (
          <p className="break-words text-xs text-muted-foreground">Accepter remplace ce passage dans votre texte (pensez à enregistrer ensuite) ; refuser le laisse tel quel.</p>
        )}
        {pending && applyDisabled && (
          <p className="break-words text-xs text-muted-foreground">Une génération est en cours : patientez avant d&apos;accepter.</p>
        )}
      </section>
    </li>
  );
}

/** Panneau de révision : chaque proposition est acceptée ou refusée individuellement. */
export function RewriteReview({
  report,
  items,
  costUsd,
  requestedCount,
  applyDisabled,
  onAccept,
  onReject,
  onClose,
}: {
  report: OriginalityReport;
  items: ReviewItem[];
  costUsd: number;
  requestedCount: number;
  applyDisabled: boolean;
  onAccept: (passageIndex: number) => void;
  onReject: (passageIndex: number) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const missing = missingProposalsNotice(requestedCount, items.length);
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-3">
      <h3 id={titleId} className="text-sm font-medium">
        Propositions de réécriture ({items.length})
      </h3>
      <p aria-live="polite" role="status" className="break-words text-sm text-muted-foreground">
        {reviewSummary(items)}
      </p>
      {items.length > 0 && (
        <ul className="space-y-3">
          {items.map((item) => (
            <ReviewCard
              key={item.proposal.passageIndex}
              item={item}
              number={displayNumber(report, item.proposal.passageIndex)}
              applyDisabled={applyDisabled}
              onAccept={() => onAccept(item.proposal.passageIndex)}
              onReject={() => onReject(item.proposal.passageIndex)}
            />
          ))}
        </ul>
      )}
      {missing && <p role="status" className="break-words text-sm text-amber-500">{missing}</p>}
      <p className="break-words text-xs text-muted-foreground">{rewriteCostText(costUsd)}</p>
      <Button type="button" variant="outline" onClick={onClose} className="pointer-coarse:min-h-10">
        Fermer
      </Button>
    </section>
  );
}

/**
 * Section de réécriture de l'onglet Originalité : bouton global, devis, exécution, révision.
 * Ne rend rien sans fournisseur ni API de réécriture.
 */
export function RewriteSection({ report }: { report?: OriginalityReport }) {
  const rewrite = useRewrite();
  const reasonId = useId();
  if (!rewrite) return null;
  const { state } = rewrite;
  const data = report ?? rewrite.run.report;

  if (state.phase === "quoting" || state.phase === "confirm") {
    return (
      <div className="min-w-0">
        <RewriteQuoteCard
          quote={state.phase === "confirm" ? state.quote : null}
          notice={state.notice}
          loading={state.phase === "quoting"}
          onConfirm={rewrite.confirm}
          onCancel={rewrite.cancel}
        />
      </div>
    );
  }
  if (state.phase === "running") return <RewriteRunning count={state.indexes.length} />;
  if (state.phase === "review") {
    return (
      <RewriteReview
        report={data}
        items={state.items}
        costUsd={state.costUsd}
        requestedCount={state.requestedCount}
        applyDisabled={rewrite.applyDisabled}
        onAccept={rewrite.accept}
        onReject={rewrite.reject}
        onClose={rewrite.close}
      />
    );
  }

  const count = candidateIndexes(data, "all").length;
  if (count === 0 && state.phase === "idle") return null;
  const reason = rewrite.startBlockedReason ?? (count === 0 ? "Aucun passage à réécrire." : null);
  const disabled = reason !== null;
  return (
    <div className="min-w-0 space-y-2">
      {state.phase === "error" && (
        <ErrorNotice
          error={{
            kind: state.error.kind === "cap_reached" || state.error.kind === "not_configured" ? state.error.kind : "other",
            title: state.error.title,
            message: state.error.message,
            settingsAnchor: rewrite.siteId ? state.error.settingsAnchor : null,
          }}
          siteId={rewrite.siteId ?? ""}
          onDismiss={rewrite.close}
        />
      )}
      <div className="space-y-1.5">
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          aria-describedby={disabled ? reasonId : undefined}
          onClick={() => rewrite.ask("all")}
          className="pointer-coarse:min-h-10"
        >
          {globalRewriteLabel(data)}
        </Button>
        {disabled && (
          <p id={reasonId} className="break-words text-xs text-muted-foreground">
            {reason}
          </p>
        )}
      </div>
    </div>
  );
}

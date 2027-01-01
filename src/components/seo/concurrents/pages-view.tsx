"use client";

/**
 * Onglet « Nouvelles pages » : par concurrent suivi, une carte avec le statut de la veille, la date du dernier contrôle, le
 * bouton « Vérifier maintenant » et la liste des pages apparues dans son plan du site (sitemap) ces 30 derniers jours.
 * Veille gratuite : aucun appel payant. Le résultat d'une vérification est annoncé aux lecteurs d'écran (zone `status`).
 */
import { FileSearch, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip, SectionHeader } from "@/components/seo/ui";
import { api } from "@/lib/api-client";
import type { CompetitorPagesCard, CompetitorPagesReport } from "@/lib/seo/competitors-pages-logic";
import { competitorsSettingsHref, discoveryHref } from "./empty-logic";
import { cardReferenceText, emptyListText, FREE_WATCH_NOTE, formatCheckedAt, formatDay, hiddenPagesText, knownPagesText, NEW_PAGES_TITLE, SITEMAP_HELP } from "./pages-logic";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

const linkClass = "inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11 break-all";

const STATUS_TONE: Record<string, string> = {
  ok: "bg-ok/10 text-ok",
  not_found: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
};
const STATUS_LABEL: Record<string, string> = { ok: "Veille active", not_found: "Aucun sitemap", error: "Lecture impossible" };

type CheckState = { kind: "idle" } | { kind: "loading" } | { kind: "done"; message: string } | { kind: "error"; message: string };

function CompetitorCard({ siteId, card, siteArchived }: { siteId: string; card: CompetitorPagesCard; siteArchived: boolean }) {
  const router = useRouter();
  const titleId = useId();
  const listId = useId();
  const [state, setState] = useState<CheckState>({ kind: "idle" });
  const loading = state.kind === "loading";
  const reference = cardReferenceText(card);
  const empty = emptyListText(card);
  const hidden = hiddenPagesText(card);

  async function check() {
    setState({ kind: "loading" });
    try {
      const res = await api<{ message: string }>(`/api/seo/${encodeURIComponent(siteId)}/concurrents/pages`, { method: "POST", body: { competitorId: card.competitorId } });
      setState({ kind: "done", message: res.message });
      router.refresh();
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error && err.message ? readableMessage("concurrents", null, err.message) : "La vérification a échoué. Réessayez dans un instant." });
    }
  }

  return (
    <section aria-labelledby={titleId} className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={titleId} className="text-sm font-semibold break-all">
              {card.name ? `${card.name} (${card.domain})` : card.domain}
            </h3>
            {card.status && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[card.status]}`}>{STATUS_LABEL[card.status]}</span>}
          </div>
          <p className="text-sm text-muted-foreground">{card.statusMessage}</p>
          <p className="text-xs text-muted-foreground">
            Dernier contrôle : {formatCheckedAt(card.checkedAt)} · {knownPagesText(card.totalPages)}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading || siteArchived}
          aria-describedby={siteArchived ? `${titleId}-archived` : undefined}
          aria-label={`Vérifier maintenant les pages de ${card.domain}`}
          onClick={() => void check()}
        >
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {loading ? "Vérification en cours…" : "Vérifier maintenant"}
        </Button>
      </div>
      {siteArchived && (
        <p id={`${titleId}-archived`} className="text-xs text-muted-foreground">
          Ce site est archivé : la veille est suspendue.
        </p>
      )}
      <div role="status" aria-live="polite" className={state.kind === "done" ? "rounded-lg bg-muted/60 px-3 py-2 text-sm" : "sr-only"}>
        {loading ? "Vérification en cours…" : state.kind === "done" ? state.message : ""}
      </div>
      {state.kind === "error" && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.message}
        </p>
      )}

      <div className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">{NEW_PAGES_TITLE}</h4>
        {reference && <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{reference}</p>}
        {empty && <p className="text-sm text-muted-foreground">{empty}</p>}
        {card.newPages.length > 0 && (
          <>
            <p id={listId} className="text-xs text-muted-foreground">
              {card.newPagesCount} nouvelle{card.newPagesCount > 1 ? "s" : ""} page{card.newPagesCount > 1 ? "s" : ""}, de la plus récente à la plus ancienne.
            </p>
            <ul aria-labelledby={listId} className="divide-y divide-border/60 rounded-lg border border-border/60">
              {card.newPages.map((p) => (
                <li key={p.url} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words">{p.title}</p>
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                      {p.url}
                      <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
                    </a>
                  </div>
                  <p className="shrink-0 text-xs text-muted-foreground tabular-nums">Vue le {formatDay(p.firstSeenAt)}</p>
                </li>
              ))}
            </ul>
            {hidden && <p className="text-xs text-muted-foreground">{hidden}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function NoCompetitors({ siteId }: { siteId: string }) {
  return (
    <section role="status" className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center">
      <span className="text-muted-foreground" aria-hidden>
        <FileSearch className="size-6" />
      </span>
      <h2 className="text-sm font-semibold">Aucun concurrent suivi pour ce site</h2>
      <div className="max-w-md space-y-2 text-sm text-muted-foreground">
        <p>La veille des nouvelles pages lit le plan du site de chaque concurrent suivi : sans concurrent, il n&apos;y a rien à surveiller.</p>
        <p className="flex flex-wrap justify-center gap-x-3">
          <Link href={competitorsSettingsHref(siteId)} className={linkClass}>
            Ajouter des concurrents
          </Link>
          <Link href={discoveryHref(siteId)} className={linkClass}>
            Ouvrir la Découverte
          </Link>
        </p>
      </div>
    </section>
  );
}

export function CompetitorPagesView({ siteId, report }: { siteId: string; report: CompetitorPagesReport }) {
  return (
    <div className="space-y-4">
      <SectionHeader as="h2" title="Nouvelles pages des concurrents" description="Les pages que vos concurrents suivis ont publiées récemment, repérées dans leur plan du site." />
      <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {FREE_WATCH_NOTE}
        <InfoTip label="Aide : sitemap" text={SITEMAP_HELP} />
      </p>
      {report.competitors.length === 0 ? <NoCompetitors siteId={siteId} /> : report.competitors.map((c) => <CompetitorCard key={c.competitorId} siteId={siteId} card={c} siteArchived={report.siteArchived} />)}
    </div>
  );
}

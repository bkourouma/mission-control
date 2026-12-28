import { ChevronRight, ExternalLink, PenLine, Sparkles, TrendingUp } from "lucide-react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { HANDOFF_TARGET_LABELS, type ContentStrategyResult, type HandoffTarget } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { DifficultyBadge } from "./difficulty-badge";
import { formatVolume } from "./keyword-format";
import {
  LEGACY_STRATEGY_NOTICE,
  groupingRuleText,
  isLegacyStrategyResult,
  sortedDiscarded,
  sortedTopicCards,
  sortedUnassigned,
  type KeywordRow,
  type TopicCardData,
} from "./strategy-logic";

/** Volume mensuel d'un mot-clé : « 1 900 / mois », « — » si inconnu. */
function volumeText(volume: number | null): string {
  return volume === null ? "—" : `${formatVolume(volume)} / mois`;
}

function KeywordLine({ row }: { row: KeywordRow }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
      <span className="min-w-0 break-words text-sm">{row.keyword}</span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">{volumeText(row.volume)}</span>
        <DifficultyBadge value={row.difficulty} />
      </span>
    </li>
  );
}

function TopicCard({ card, onHandoff, busy }: { card: TopicCardData; onHandoff?: (to: HandoffTarget, keyword: string) => void; busy: boolean }) {
  const pillar = card.pillar;
  return (
    <article className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <header className="min-w-0 space-y-1">
        <h3 className="break-words text-base font-semibold tracking-tight">{card.label}</h3>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Volume total : <strong className="font-medium text-foreground">{volumeText(card.totalVolume)}</strong>
          </span>
          <span className="inline-flex items-center gap-1">
            Difficulté moyenne : <DifficultyBadge value={card.averageDifficulty} />
          </span>
        </p>
      </header>

      <section
        aria-label={`${card.roleLabel} du sujet ${card.label}`}
        className={cn("relative min-w-0 space-y-2 rounded-lg p-3", card.role === "pillar" ? "bg-primary/5" : "bg-surface-sunken")}
      >
        <div className="flex items-center gap-1">
          <p className={cn("text-xs font-medium uppercase tracking-wide", card.role === "pillar" ? "text-primary" : "text-muted-foreground")}>{card.roleLabel}</p>
          {card.role === "pillar" && <InfoTip label={card.roleLabel} text="La page principale d’un grand sujet : elle le traite en entier et renvoie vers les sous-pages." />}
        </div>
        <p className="break-words text-sm font-semibold">{pillar.keyword}</p>
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{volumeText(pillar.volume)}</span>
          <DifficultyBadge value={pillar.difficulty} />
        </p>
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            Adresses partagées par les 10 premiers résultats : <span className="font-medium text-foreground">{pillar.sharedLabel}</span>
          </p>
          {pillar.sharedUrls.length > 0 && (
            <ul className="space-y-0.5 text-xs">
              {pillar.sharedUrls.map((url) => (
                <li key={url.href} className="min-w-0">
                  <a
                    href={url.href}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex max-w-full items-center gap-1 break-all text-info underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="min-w-0">{url.label}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden />
                    <span className="sr-only">(nouvel onglet)</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {card.subpageCount > 0 ? (
        <details className="group min-w-0 rounded-lg border border-border">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
            {card.subpageCountLabel}
          </summary>
          <ul aria-label={`Sous-pages du sujet ${card.label}`} className="divide-y divide-border px-3 pb-1">
            {card.subpages.map((row) => (
              <KeywordLine key={row.keyword} row={row} />
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-xs text-muted-foreground">{card.subpageCountLabel}</p>
      )}

      {card.supports.length > 0 && (
        <details className="group min-w-0 rounded-lg border border-dashed border-border">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
            {card.supportCountLabel}
          </summary>
          <p className="px-3 text-xs text-muted-foreground">Mots-clés isolés, proches de ce sujet : une courte page chacun, avec un lien vers la page principale.</p>
          <ul aria-label={`Pages de soutien du sujet ${card.label}`} className="divide-y divide-border px-3 pb-1">
            {card.supports.map((row) => (
              <KeywordLine key={row.keyword} row={row} />
            ))}
          </ul>
        </details>
      )}

      {onHandoff && (
        <div className="mt-auto flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onHandoff("writing", pillar.keyword)}>
            <PenLine aria-hidden />
            {card.writeLabel}
            <span className="sr-only"> « {pillar.keyword} »</span>
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onHandoff("tracking", pillar.keyword)}>
            <TrendingUp aria-hidden />
            {HANDOFF_TARGET_LABELS.tracking}
            <span className="sr-only"> pour « {pillar.keyword} »</span>
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onHandoff("supervisor_blog", pillar.keyword)}>
            <Sparkles aria-hidden />
            {HANDOFF_TARGET_LABELS.supervisor_blog}
            <span className="sr-only"> pour « {pillar.keyword} »</span>
          </Button>
        </div>
      )}
    </article>
  );
}

/** Mots-clés écartés (hors sujet) et la raison de chacun. */
function DiscardedLine({ row }: { row: KeywordRow & { reason: string } }) {
  return (
    <li className="min-w-0 space-y-0.5 py-1.5">
      <p className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm">{row.keyword}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{volumeText(row.volume)}</span>
      </p>
      <p className="break-words text-xs text-muted-foreground">{row.reason}</p>
    </li>
  );
}

/**
 * Carte des sujets d'une stratégie : une carte par sujet (volume cumulé, difficulté moyenne, page principale mise en avant
 * — « page pilier » seulement au-delà du seuil de mots-clés —, sous-pages et pages de soutien dépliables), puis les
 * mots-clés à part (ou non rattachés, ancien format) et les mots-clés écartés comme hors sujet, avec la raison.
 * Les stratégies enregistrées avant le format 2 restent affichées, avec un avertissement.
 * `onHandoff` (facultatif) active les boutons d'envoi vers la rédaction et le suivi des positions.
 */
export function TopicMap({
  result,
  onHandoff,
  busy = false,
  className,
}: {
  result: ContentStrategyResult;
  onHandoff?: (to: HandoffTarget, keyword: string) => void;
  /** Vrai pendant un envoi : les boutons sont désactivés. */
  busy?: boolean;
  className?: string;
}) {
  const cards = sortedTopicCards(result);
  const unassigned = sortedUnassigned(result);
  const discarded = sortedDiscarded(result);
  const legacy = isLegacyStrategyResult(result);

  return (
    <div className={cn("min-w-0 space-y-4", className)}>
      {legacy && (
        <div role="note">
          <Alert variant="warning" role="none" className="p-3">
            {LEGACY_STRATEGY_NOTICE}
          </Alert>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{groupingRuleText(result)}</p>

      {cards.length === 0 ? (
        <p role="status" className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {!legacy && discarded.length > 0
            ? "Aucun sujet n’a pu être formé : les mots-clés trouvés sont hors sujet par rapport à vos mots-clés de départ et à la fiche du site (voir la liste des écartés). Essayez d’autres mots-clés de départ."
            : "Aucun sujet n’a pu être formé : les résultats des mots-clés trouvés ne se recoupent pas assez. Essayez des mots-clés de départ plus proches les uns des autres."}
        </p>
      ) : (
        <ul className="grid min-w-0 gap-4 sm:grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Sujets de la stratégie">
          {cards.map((card) => (
            <li key={card.id} className="flex min-w-0">
              <TopicCard card={card} onHandoff={onHandoff} busy={busy} />
            </li>
          ))}
        </ul>
      )}

      {unassigned.length > 0 && (
        <section aria-label={legacy ? "Mots-clés non rattachés" : "Mots-clés à part"} className="min-w-0 space-y-2 rounded-xl border border-dashed border-border p-4">
          <h3 className="text-sm font-semibold">{legacy ? "Mots-clés non rattachés" : "Mots-clés à part"}</h3>
          <p className="text-xs text-muted-foreground">
            {legacy
              ? "Ces mots-clés ne partagent pas assez de résultats avec un sujet : ils demandent plutôt une page à part."
              : "Pertinents mais proches d’aucun sujet : une page à part chacun, si le volume le justifie."}
          </p>
          <ul className="divide-y divide-border">
            {unassigned.map((row) => (
              <KeywordLine key={row.keyword} row={row} />
            ))}
          </ul>
        </section>
      )}

      {discarded.length > 0 && (
        <details className="group min-w-0 rounded-xl border border-dashed border-border">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
            Écartés (hors sujet) · {discarded.length}
          </summary>
          <div className="space-y-2 px-4 pb-3">
            <p className="text-xs text-muted-foreground">
              Ces mots-clés ne correspondent ni à vos mots-clés de départ ni à la fiche du site : ils ne sont pas dans le plan. Relisez-les : un mot-clé utile
              peut servir de nouveau mot-clé de départ.
            </p>
            <ul aria-label="Mots-clés écartés (hors sujet)" className="divide-y divide-border">
              {discarded.map((row) => (
                <DiscardedLine key={row.keyword} row={row} />
              ))}
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}

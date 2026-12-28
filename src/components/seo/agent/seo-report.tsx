"use client";

import { ArrowDown, ArrowUp, Bot, Check, ChevronDown, CircleAlert, ExternalLink, FilePlus2, Globe, Minus, PencilLine, Plus, Swords, Target, Wrench } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { DelegateForm } from "@/components/seo/agent/seo-delegate";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { formatPosition, pagePath } from "@/lib/search";
import { byQueryPreferringStatus } from "@/lib/seo/keyword-place-key";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { ACTION_LABEL, PRIORITY_LABEL, TREND_LABEL, allRecommendations, recommendationIssue, type SeoRecommendation, type SeoReport } from "@/lib/seo";
import { useInvalidateSeo, useKeywords } from "@/lib/seo-hooks";
import { normalizeQuery, type KeywordStatus } from "@/lib/serp";
import { cn } from "@/lib/utils";

const ACTION_ICON: Record<SeoRecommendation["action"], typeof Plus> = { add: Plus, remove: Minus, rewrite: PencilLine, new_page: FilePlus2, technical: Wrench };
const PRIORITY_STYLE = {
  high: { variant: "urgent", icon: CircleAlert },
  medium: { variant: "warning", icon: ArrowUp },
  low: { variant: "secondary", icon: ArrowDown },
} as const;
const TREND_CLS: Record<string, string> = { up: "text-success", near: "text-success", new: "text-success", down: "text-warning", lost: "text-urgent", stable: "text-muted-foreground" };
const EFFORT_LABEL = { small: "effort léger", medium: "effort moyen", large: "gros effort" } as const;
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;
const byPriority = (a: SeoRecommendation, b: SeoRecommendation) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];

const pathOf = (url: string | null | undefined) => (url ? pagePath(url) : null);

type Delegate = (rec: SeoRecommendation) => void;

function PriorityBadge({ priority }: { priority: SeoRecommendation["priority"] }) {
  const { variant, icon: Icon } = PRIORITY_STYLE[priority];
  return (
    <Badge variant={variant}>
      <Icon data-icon="inline-start" aria-hidden />
      {PRIORITY_LABEL[priority]}
    </Badge>
  );
}

/** Repli natif (clavier et lecteur d'écran) : le titre reste visible, le détail se déplie. */
function Fold({ summary, open, className, children }: { summary: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  return (
    <details open={open} className={cn("group/fold min-w-0", className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/fold:rotate-0" aria-hidden />
        {summary}
      </summary>
      {children}
    </details>
  );
}

function Recommendation({ rec, onDelegate }: { rec: SeoRecommendation; onDelegate: Delegate | null }) {
  const Icon = ACTION_ICON[rec.action];
  return (
    <li className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
      <p className="type-card-title break-words">{rec.title}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <PriorityBadge priority={rec.priority} />
        <Badge variant="outline">
          <Icon data-icon="inline-start" aria-hidden /> {ACTION_LABEL[rec.action]}
        </Badge>
        {rec.effort && <span className="text-muted-foreground">{EFFORT_LABEL[rec.effort]}</span>}
      </div>
      {(rec.keywords.length > 0 || rec.page) && (
        <p className="text-xs break-all text-muted-foreground">
          {rec.page && <span className="font-mono">{pathOf(rec.page)}</span>}
          {rec.page && rec.keywords.length > 0 && " · "}
          {rec.keywords.length > 0 && <>mots-clés : {rec.keywords.join(", ")}</>}
        </p>
      )}
      <Fold open={rec.priority === "high"} summary={<span className="text-sm text-muted-foreground">Détail</span>}>
        <p className="max-w-[75ch] text-sm leading-7 break-words whitespace-pre-wrap text-muted-foreground">{rec.details}</p>
      </Fold>
      {onDelegate && (
        <Button size="sm" variant="outline" aria-label={`Confier à Claude : ${rec.title}`} onClick={() => onDelegate(rec)}>
          <Bot data-icon="inline-start" /> Confier à Claude
        </Button>
      )}
    </li>
  );
}

/**
 * Rapport de l'agent SEO : synthèse, puis page par page (constat, mots-clés, recommandations), le site entier,
 * et ce que font les concurrents. Chaque recommandation peut être confiée à Claude (issue → pull request sur le dépôt du site).
 */
export function SeoReportView({
  report,
  siteId,
  domain,
  auditUrl,
  date,
  positionsHref,
}: {
  report: SeoReport;
  siteId: string | null;
  domain: string;
  auditUrl: string | null;
  date: string;
  /** Adresse de l'écran « Positions » du site (/seo/<id>/positions) : le lien vers les objectifs n'apparaît que si elle est connue. */
  positionsHref?: string | null;
}) {
  const [delegating, setDelegating] = useState<SeoRecommendation | null>(null);
  const all = allRecommendations(report);
  const high = all.filter((r) => r.priority === "high").length;
  const first = [...report.pages.flatMap((p) => p.recommendations.map((r) => ({ ...r, page: r.page || p.url }))), ...report.site.recommendations].filter((r) => r.priority === "high");
  const onDelegate: Delegate | null = siteId ? setDelegating : null;

  return (
    <div className="space-y-5">
      <section aria-labelledby="seo-summary" className="space-y-2 rounded-xl border border-border bg-card p-4">
        <h2 id="seo-summary" className="text-base font-semibold">
          Synthèse
        </h2>
        <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap">{report.summary}</p>
        <p className="text-xs text-muted-foreground">
          {all.length} recommandation{all.length > 1 ? "s" : ""}
          {high > 0 && ` dont ${high} prioritaire${high > 1 ? "s" : ""}`} · {report.pages.length} page{report.pages.length > 1 ? "s" : ""} examinée{report.pages.length > 1 ? "s" : ""}
          {report.competitors.length > 0 && ` · ${report.competitors.length} recherche${report.competitors.length > 1 ? "s" : ""} de concurrents`}
        </p>
        {first.length > 0 && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <h3 className="type-card-title">À faire en premier</h3>
            <ul className="space-y-1.5">
              {first.slice(0, 5).map((r, i) => (
                <li key={i} className="flex min-w-0 items-start gap-2 text-sm">
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
                  <span className="min-w-0 break-words">
                    {r.title}
                    {r.page ? <span className="font-mono text-xs break-all text-muted-foreground"> · {pathOf(r.page)}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {first.length > 5 && <p className="text-xs text-muted-foreground">Les autres priorités hautes sont dans le détail ci-dessous.</p>}
          </div>
        )}
      </section>

      {(report.competition || report.objectives.length > 0 || report.keywordTargets.length > 0) && <TargetsReport report={report} siteId={siteId} positionsHref={positionsHref ?? null} />}

      {report.pages.length > 0 && (
        <section aria-labelledby="seo-pages" className="space-y-3">
          <h2 id="seo-pages" className="text-base font-semibold">
            Page par page
          </h2>
          {report.pages.map((p, i) => {
            const urgent = p.recommendations.filter((r) => r.priority === "high").length;
            return (
              <article key={`${p.url}-${i}`} className="rounded-xl border border-border bg-card px-3 py-1 sm:px-4">
                <Fold
                  open={i === 0 || urgent > 0}
                  summary={
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono text-sm font-medium break-all">{safeHttpUrl(p.url) ? pathOf(p.url) : p.url}</span>
                      <span className="text-xs text-muted-foreground">
                        {p.recommendations.length} recommandation{p.recommendations.length > 1 ? "s" : ""}
                        {urgent > 0 ? ` dont ${urgent} prioritaire${urgent > 1 ? "s" : ""}` : ""}
                      </span>
                    </span>
                  }
                >
                  <div className="space-y-3 pt-1 pb-3">
                    {/* Adresse non http(s) (rapport de l'Agent) : jamais un lien, juste le texte du titre. */}
                    {safeHttpUrl(p.url) && (
                      <a href={safeHttpUrl(p.url)!} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">
                        Ouvrir la page <ExternalLink className="size-3 shrink-0" aria-hidden />
                        <span className="sr-only">(nouvel onglet)</span>
                      </a>
                    )}
                    {p.keywords.length > 0 && (
                      <ul className="flex flex-wrap gap-1.5" aria-label="Mots-clés de la page">
                        {p.keywords.map((k, j) => (
                          <li key={`${k.query}-${j}`} className="rounded-md bg-muted px-1.5 py-0.5 text-xs">
                            {k.query}{" "}
                            <span className={cn("font-medium", TREND_CLS[k.trend])}>
                              {TREND_LABEL[k.trend]}
                              {k.position ? ` · ${formatPosition(k.position)}` : ""}
                              {k.previousPosition ? ` (avant ${formatPosition(k.previousPosition)})` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {p.diagnosis && <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap">{p.diagnosis}</p>}
                    {p.recommendations.length > 0 && (
                      <ol className="space-y-2">
                        {[...p.recommendations].sort(byPriority).map((r, j) => (
                          <Recommendation key={j} rec={{ ...r, page: r.page || p.url }} onDelegate={onDelegate} />
                        ))}
                      </ol>
                    )}
                  </div>
                </Fold>
              </article>
            );
          })}
        </section>
      )}

      {(report.site.diagnosis || report.site.recommendations.length > 0) && (
        <section aria-labelledby="seo-site" className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 id="seo-site" className="flex items-center gap-2 text-base font-semibold">
            <Globe className="size-4 text-muted-foreground" aria-hidden /> Le site entier
          </h2>
          {report.site.diagnosis && <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap">{report.site.diagnosis}</p>}
          {report.site.recommendations.length > 0 && (
            <ol className="space-y-2">
              {[...report.site.recommendations].sort(byPriority).map((r, j) => (
                <Recommendation key={j} rec={r} onDelegate={onDelegate} />
              ))}
            </ol>
          )}
        </section>
      )}

      {report.competitors.length > 0 && (
        <section aria-labelledby="seo-competitors" className="rounded-xl border border-border bg-card px-3 py-1 sm:px-4">
          <Fold
            summary={
              <h2 id="seo-competitors" className="flex items-center gap-2 text-base font-semibold">
                <Swords className="size-4 text-muted-foreground" aria-hidden /> Ce que font les concurrents
              </h2>
            }
          >
          <div className="space-y-3 py-2">
          {report.competitors.map((c, i) => (
            <div key={`${c.query}-${i}`} className="space-y-1.5">
              <p className="text-sm font-medium">« {c.query} »</p>
              <ul className="space-y-1">
                {c.leaders.map((l, j) => (
                  <li key={j} className="text-xs text-muted-foreground">
                    {safeHttpUrl(l.url) ? (
                      <a href={safeHttpUrl(l.url)!} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-foreground break-all underline-offset-2 hover:underline">
                        {l.title || l.url}
                      </a>
                    ) : (
                      <span className="font-medium text-foreground break-all">{l.title || l.url}</span>
                    )}{" "}
                    — {l.strengths}
                  </li>
                ))}
              </ul>
              {c.takeaways && <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap">{c.takeaways}</p>}
            </div>
          ))}
          </div>
          </Fold>
        </section>
      )}

      <Dialog open={!!delegating} onOpenChange={(open) => !open && setDelegating(null)}>
        <DialogContent>{delegating && siteId && <DelegateForm siteId={siteId} initial={recommendationIssue(delegating, { domain, auditUrl, date })} onClose={() => setDelegating(null)} />}</DialogContent>
      </Dialog>
    </div>
  );
}

const STATUS_LABEL: Record<KeywordStatus, string> = { TRACKED: "suivi", REJECTED: "écarté", PROPOSED: "proposé" };

/** Concurrence, diagnostic de chaque objectif suivi, et mots-clés que Claude propose comme nouveaux objectifs (à valider ici ou sur la page du site). */
function TargetsReport({ report, siteId, positionsHref }: { report: SeoReport; siteId: string | null; positionsHref: string | null }) {
  const { data } = useKeywords(siteId);
  const invalidate = useInvalidateSeo();
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useActionLock();
  // Une requête peut exister dans plusieurs lieux : la ligne suivie l'emporte sur une proposée, puis sur une écartée.
  const byQuery = byQueryPreferringStatus([...(data?.tracked ?? []), ...(data?.proposed ?? []), ...(data?.rejected ?? []).map((r) => ({ ...r, status: "REJECTED" as const }))]);
  const full = !!data && data.tracked.length >= data.maxTracked;

  const decide = async (kw: { id: string; query: string }, status: KeywordStatus) => {
    if (!siteId || !lock.acquire(kw.id)) return;
    setBusy(kw.id);
    try {
      await api(`/api/analytics/${siteId}/keywords/${kw.id}`, { method: "PATCH", body: { status } });
      invalidate(siteId);
      toast.success(status === "TRACKED" ? `« ${kw.query} » est maintenant un objectif` : `« ${kw.query} » est écarté`);
    } catch (err) {
      toast.error(messageEchec(err, "Le mot-clé n'a pas pu être enregistré. Réessayez dans un instant."));
    } finally {
      lock.release(kw.id);
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="seo-targets" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <h2 id="seo-targets" className="flex items-center gap-2 text-base font-semibold">
        <Target className="size-4 text-muted-foreground" aria-hidden /> Objectifs et concurrence
      </h2>

      {report.competition && (
        <div className="space-y-1">
          <h3 className="text-xs font-medium text-muted-foreground">Qui occupe la 1re page</h3>
          <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap">{report.competition}</p>
        </div>
      )}

      {report.objectives.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">Mots-clés objectifs suivis</h3>
          <ul className="space-y-2">
            {report.objectives.map((o, i) => (
              <li key={`${o.query}-${i}`} className="space-y-0.5">
                <p className="text-sm font-medium">« {o.query} »</p>
                <p className="text-sm max-w-[75ch] leading-7 break-words whitespace-pre-wrap text-muted-foreground">{o.diagnosis}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.keywordTargets.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">Nouveaux objectifs proposés</h3>
          <ul className="space-y-2">
            {report.keywordTargets.map((t, i) => {
              const kw = byQuery.get(normalizeQuery(t.query));
              return (
                <li key={`${t.query}-${i}`} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-background/60 p-3">
                  <div className="min-w-0 flex-1 basis-60 space-y-1">
                    <p className="text-sm font-medium break-words">{t.query}</p>
                    {t.reason && <p className="text-xs leading-relaxed text-muted-foreground">{t.reason}</p>}
                    <p className="text-xs text-muted-foreground">{t.page ? <>Page : <span className="font-mono">{pathOf(t.page)}</span></> : "Page à créer"}</p>
                  </div>
                  {kw?.status === "PROPOSED" ? (
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" aria-label={`Suivre le mot-clé « ${kw.query} »`} loading={busy === kw.id} disabled={full} onClick={() => decide(kw, "TRACKED")} title={full && data ? `Le plafond de ${data.maxTracked} mots-clés suivis est atteint : retirez-en un dans l’onglet Positions` : undefined}>
                        <Check data-icon="inline-start" /> Suivre
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Écarter le mot-clé « ${kw.query} »`} disabled={busy === kw.id} onClick={() => decide(kw, "REJECTED")}>
                        Écarter
                      </Button>
                    </div>
                  ) : kw ? (
                    <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{STATUS_LABEL[kw.status]}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {full && data && <p className="text-xs text-warning">Le plafond de {data.maxTracked} mots-clés suivis est atteint : retirez-en un dans l&apos;onglet Positions avant d&apos;en suivre un autre.</p>}
          {positionsHref && (
            <Link href={positionsHref} className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-2 hover:underline">
              Voir les objectifs et les concurrents du site
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

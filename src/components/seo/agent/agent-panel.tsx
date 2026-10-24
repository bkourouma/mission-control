"use client";

import { useQuery } from "@tanstack/react-query";
import { Archive, Bot, ChevronRight, Download, Loader2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import { ago } from "@/lib/format";
import { SEARCH_RANGE_DAYS, type SearchRange } from "@/lib/search";
import { auditsKey, useInvalidateSeo } from "@/lib/seo-hooks";
import type { RunDto } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ANALYSIS_RANGE_ITEMS, DEFAULT_ANALYSIS_RANGE, agentMode, auditDate, auditErrorLabel, buildAuditRequestBody, daysLabel, historyView, lastSuccessfulAudit, loadErrorMessage, runningAudit } from "./logic";
import { SeoAutopilotPanel } from "@/components/sites/seo-autopilot-panel";
import { SiteRepoSelect } from "./seo-delegate";

function Card({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-xl border border-border bg-card p-4 text-card-foreground md:p-5">
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Agent SEO d'un site : un bouton confie à Claude l'examen complet (mots-clés en hausse et en baisse, pages concernées,
 * concurrents dans Google, site entier) ; ses recommandations peuvent ensuite lui être confiées sur le dépôt du site.
 * `umamiId` est l'identifiant Umami du site : c'est lui qui relie le site aux analyses (routes /api/analytics/[id]/…).
 */
export function AgentPanel({ siteId, umamiId, archived, initialAudits }: { siteId: string; umamiId: string; archived: boolean; initialAudits?: RunDto[] }) {
  const router = useRouter();
  const invalidate = useInvalidateSeo();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: auditsKey(umamiId),
    queryFn: () => api<RunDto[]>(`/api/analytics/${umamiId}/audits`),
    initialData: initialAudits,
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 4_000 : 60_000),
  });
  const [starting, setStarting] = useState(false);
  const [all, setAll] = useState(false);
  const [analysisRange, setAnalysisRange] = useState<SearchRange>(DEFAULT_ANALYSIS_RANGE);
  const list = data ?? [];
  const running = runningAudit(list);
  const lastDone = lastSuccessfulAudit(list);
  const mode = agentMode({ linked: true, archived, running: !!running });
  const history = historyView(list, all);

  const start = async () => {
    setStarting(true);
    try {
      const run = await api<RunDto>(`/api/analytics/${umamiId}/audits`, { method: "POST", body: buildAuditRequestBody(analysisRange) });
      invalidate(umamiId);
      toast.success("Analyse confiée à Claude : elle démarre dans la minute");
      router.push(`/runs/${run.id}`);
    } catch (err) {
      toast.error((err as Error).message);
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader title="Agent SEO" description="Claude examine votre site, puis rédige un rapport avec des recommandations priorisées que vous pouvez lui confier." />

      {isError && !data ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm">
          <TriangleAlert className="size-4 shrink-0 text-urgent" aria-hidden />
          <p className="min-w-0 flex-1 basis-60">{loadErrorMessage(error)}</p>
          <Button variant="outline" className="min-h-10" onClick={() => void refetch()} disabled={isFetching}>
            Réessayer
          </Button>
        </div>
      ) : (
        isError && (
          <p role="status" className="text-xs text-muted-foreground">
            L&apos;actualisation a échoué : les données affichées datent de la dernière réussite.
          </p>
        )
      )}

      <Card id="agent-launch" title="Lancer une analyse">
        <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
          Claude examine les mots-clés en hausse et en baisse, relit les pages concernées, étudie qui occupe la 1re page Google, propose des mots-clés objectifs, puis dit quoi ajouter, retirer ou créer — page par page et pour tout le site. Comptez quelques minutes.
        </p>
        {mode === "archived" && (
          <p role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
            <Archive className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Ce site est archivé : les analyses passées restent consultables, mais aucune nouvelle analyse ne peut être lancée. Désarchivez-le dans les{" "}
              <Link href={`/seo/${encodeURIComponent(siteId)}/parametres`} className="font-medium text-primary underline-offset-2 hover:underline">
                paramètres
              </Link>
              .
            </span>
          </p>
        )}
        {mode === "ready" && (
          <fieldset className="space-y-1.5" disabled={starting}>
            <legend className="text-sm font-medium">Période analysée</legend>
            <div className="inline-flex max-w-full gap-1 rounded-lg bg-muted/60 p-1">
              {ANALYSIS_RANGE_ITEMS.map((item) => (
                <label
                  key={item.value}
                  className={cn(
                    "flex min-h-10 min-w-16 cursor-pointer items-center justify-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60",
                    analysisRange === item.value && "bg-card font-medium text-foreground shadow-sm",
                  )}
                >
                  <input type="radio" name="agent-analysis-range" value={item.value} checked={analysisRange === item.value} onChange={() => setAnalysisRange(item.value)} className="sr-only" />
                  {item.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Claude compare cette période à celle d&apos;avant.</p>
          </fieldset>
        )}
        {starting && (
          <p className="text-xs text-muted-foreground">
            Lecture des pages du site et, si Search Console est relié, de ses données ({daysLabel(SEARCH_RANGE_DAYS[analysisRange])} et la période d&apos;avant) : quelques secondes. Sans données Search Console, l&apos;analyse part de l&apos;accueil et des pages du sitemap.
          </p>
        )}
        {mode === "running" && running ? (
          <Link href={`/runs/${running.id}`} className={cn(buttonVariants({ variant: "outline" }), "min-h-10")}>
            <Loader2 className="animate-spin" data-icon="inline-start" /> Analyse en cours : suivre
          </Link>
        ) : mode === "ready" ? (
          <Button className="min-h-10" onClick={start} disabled={starting || isPending}>
            {starting ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Bot data-icon="inline-start" />}
            {starting ? "Préparation des données…" : "Lancer une analyse"}
          </Button>
        ) : null}
      </Card>

      {isPending ? (
        <div className="space-y-3" aria-busy="true" aria-label="Chargement des analyses">
          <Skeleton className="h-32" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <>
          <Card id="agent-last" title="Dernière analyse">
            {lastDone ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">Réalisée {ago(auditDate(lastDone))}</p>
                {lastDone.summary && <p className="line-clamp-6 text-sm leading-relaxed whitespace-pre-wrap">{lastDone.summary}</p>}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                  <Link href={`/runs/${lastDone.id}`} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline">
                    Voir le rapport et les recommandations <ChevronRight className="size-4" aria-hidden />
                  </Link>
                  <a href={`/api/runs/${lastDone.id}/markdown`} download className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                    <Download className="size-4" aria-hidden /> Télécharger le rapport (.md)
                  </a>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {list.length === 0 ? "Aucune analyse pour l'instant. Lancez la première : Claude lit tout, cherche les concurrents, puis rend son rapport ici." : "Aucune analyse n'a encore abouti. Consultez l'historique ci-dessous pour en comprendre la raison."}
              </p>
            )}
          </Card>

          {list.length > 0 && (
            <Card id="agent-history" title="Historique des analyses">
              <ul className="divide-y divide-border/60">
                {history.shown.map((a) => {
                  const err = auditErrorLabel(a.error);
                  return (
                    <li key={a.id}>
                      <Link href={`/runs/${a.id}`} className="group flex min-h-11 items-center gap-2.5 rounded py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <RunStatusBadge status={a.status} stopRequested={a.stopRequested} className="w-28 justify-center whitespace-nowrap" />
                        <span className="min-w-0 flex-1 truncate text-muted-foreground group-hover:text-foreground">
                          {ago(a.createdAt)}
                          {err ? ` · ${err}` : ""}
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {history.toggleLabel && (
                <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="min-h-10 text-sm text-primary underline-offset-2 hover:underline">
                  {history.toggleLabel}
                </button>
              )}
            </Card>
          )}
        </>
      )}

      <Card id="agent-repo" title="Dépôt GitHub du site">
        <div className="space-y-1.5">
          <Label htmlFor="site-repo-main" className="text-sm font-normal text-muted-foreground">
            Le dépôt qui contient le code de ce site : il sert à confier une recommandation à Claude, qui ouvre alors une pull request à relire.
          </Label>
          <SiteRepoSelect siteId={umamiId} id="site-repo-main" />
        </div>
      </Card>

      <Card id="agent-autopilot" title="Pilote automatique">
        <SeoAutopilotPanel siteId={umamiId} />
      </Card>
    </div>
  );
}

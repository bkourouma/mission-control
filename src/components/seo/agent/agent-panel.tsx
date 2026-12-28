"use client";

import { useQuery } from "@tanstack/react-query";
import { Archive, Bot, ChevronRight, Download, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import { ago } from "@/lib/format";
import { SEARCH_RANGE_DAYS, type SearchRange } from "@/lib/search";
import { auditsKey, useInvalidateSeo } from "@/lib/seo-hooks";
import type { RunDto } from "@/lib/types";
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
  const lock = useActionLock();
  const [all, setAll] = useState(false);
  const [analysisRange, setAnalysisRange] = useState<SearchRange>(DEFAULT_ANALYSIS_RANGE);
  const list = data ?? [];
  const running = runningAudit(list);
  const lastDone = lastSuccessfulAudit(list);
  const mode = agentMode({ linked: true, archived, running: !!running });
  const history = historyView(list, all);

  const start = async () => {
    if (!lock.acquire()) return;
    setStarting(true);
    try {
      const run = await api<RunDto>(`/api/analytics/${umamiId}/audits`, { method: "POST", body: buildAuditRequestBody(analysisRange) });
      invalidate(umamiId);
      toast.success("Analyse confiée à Claude : elle démarre dans la minute");
      router.push(`/runs/${run.id}`);
    } catch (err) {
      toast.error(messageEchec(err, "L'analyse n'a pas pu être lancée. Réessayez dans un instant."));
      setStarting(false);
      lock.release(); // en cas de succès le verrou reste pris : on quitte la page
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader title="Agent SEO" description="Claude examine votre site, puis rédige un rapport avec des recommandations priorisées que vous pouvez lui confier." />

      {isError && !data ? (
        <ErrorState title="Les analyses n'ont pas pu être chargées" description={loadErrorMessage(error)} onRetry={() => void refetch()} retrying={isFetching} />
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
        <dl className="grid gap-3 rounded-lg bg-surface-sunken p-3 text-sm sm:grid-cols-3">
          <div className="min-w-0 space-y-0.5">
            <dt className="font-medium">Ce qu&apos;il lit</dt>
            <dd className="text-muted-foreground">Search Console (si elle est reliée), les pages du site et son plan, vos mots-clés suivis, le dernier relevé Google et des pages du web (dont celles des concurrents).</dd>
          </div>
          <div className="min-w-0 space-y-0.5">
            <dt className="font-medium">Ce qu&apos;il modifie</dt>
            <dd className="text-muted-foreground">Rien sur votre site. Il rédige un rapport consultable ici. Si un dépôt GitHub est relié (plus bas), le rapport y est aussi proposé dans une proposition de modification (PR) : à fusionner par vous, sauf si ce dépôt fusionne automatiquement les propositions de Claude.</dd>
          </div>
          <div className="min-w-0 space-y-0.5">
            <dt className="font-medium">Ce que ça coûte</dt>
            <dd className="text-muted-foreground">Coût et durée limités par les plafonds réglés sur le serveur. Le coût réel est indiqué sur la page de l&apos;analyse.</dd>
          </div>
        </dl>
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
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Période analysée</p>
            <SegmentedControl label="Période analysée" value={analysisRange} onValueChange={setAnalysisRange} options={ANALYSIS_RANGE_ITEMS} disabled={starting} />
            <p className="text-xs text-muted-foreground">Claude compare cette période à celle d&apos;avant.</p>
          </div>
        )}
        {starting && (
          <p className="text-xs text-muted-foreground">
            Lecture des pages du site et, si Search Console est relié, de ses données ({daysLabel(SEARCH_RANGE_DAYS[analysisRange])} et la période d&apos;avant) : quelques secondes. Sans données Search Console, l&apos;analyse part de l&apos;accueil et des pages du sitemap.
          </p>
        )}
        {mode === "running" && running ? (
          <Link href={`/runs/${running.id}`} className={buttonVariants({ variant: "outline" })}>
            <Loader2 className="animate-spin" data-icon="inline-start" /> Analyse en cours : suivre
          </Link>
        ) : mode === "ready" ? (
          <Button onClick={start} loading={starting} disabled={isPending}>
            <Bot data-icon="inline-start" />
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
                <Button variant="link" onClick={() => setAll((v) => !v)} aria-expanded={all} className="px-0">
                  {history.toggleLabel}
                </Button>
              )}
            </Card>
          )}
        </>
      )}

      <Card id="agent-repo" title="Dépôt GitHub du site">
        <div className="space-y-1.5">
          <Label htmlFor="site-repo-main" className="text-sm font-normal text-muted-foreground">
            Le dépôt qui contient le code de ce site : il sert à confier une recommandation à Claude, qui propose ses changements dans une proposition de modification (PR) quand il y en a.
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

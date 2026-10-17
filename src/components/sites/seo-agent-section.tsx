"use client";

import { Bot, ChevronRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { SiteRepoSelect } from "@/components/sites/seo-delegate";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { type Range } from "@/lib/analytics";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import { ago } from "@/lib/format";
import { SEARCH_RANGE_DAYS, searchRangeOf } from "@/lib/search";
import { useAudits, useInvalidateSeo } from "@/lib/seo-hooks";
import type { RunDto } from "@/lib/types";

const SHOWN = 4;

/**
 * Agent SEO d'un site : un bouton confie à Claude l'examen complet (mots-clés en hausse et en baisse, pages concernées,
 * concurrents dans Google, site entier) ; ses recommandations peuvent ensuite lui être confiées sur le dépôt du site.
 */
export function SeoAgentSection({ id, range }: { id: string; range: Range }) {
  const router = useRouter();
  const { data: audits, isPending } = useAudits(id);
  const invalidate = useInvalidateSeo();
  const [starting, setStarting] = useState(false);
  const [all, setAll] = useState(false);
  const list = audits ?? [];
  const running = list.find((a) => isActive(a.status));
  const lastDone = list.find((a) => a.status === "SUCCESS");
  const searchRange = searchRangeOf(range);

  const start = async () => {
    setStarting(true);
    try {
      const run = await api<RunDto>(`/api/analytics/${id}/audits`, { method: "POST", body: { range: searchRange } });
      invalidate(id);
      toast.success("Analyse confiée à Claude : elle démarre dans la minute");
      router.push(`/runs/${run.id}`);
    } catch (err) {
      toast.error((err as Error).message);
      setStarting(false);
    }
  };

  const shown = all ? list : list.slice(0, SHOWN);

  return (
    <section aria-labelledby="seo-agent-title" className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="seo-agent-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Bot className="size-4 text-muted-foreground" aria-hidden /> Analyse SEO par Claude
          </h2>
          <p className="text-sm text-muted-foreground">
            Claude examine les mots-clés en hausse et en baisse, relit les pages concernées, étudie qui occupe la 1re page Google, propose des mots-clés objectifs, puis dit quoi ajouter, retirer ou créer — page par page et pour tout le site.
          </p>
        </div>
        {running ? (
          <Link href={`/runs/${running.id}`} className={buttonVariants({ variant: "outline" })}>
            <Loader2 className="animate-spin" data-icon="inline-start" /> Analyse en cours : suivre
          </Link>
        ) : (
          <Button onClick={start} disabled={starting || isPending}>
            {starting ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Bot data-icon="inline-start" />}
            {starting ? "Préparation des données…" : "Lancer une analyse"}
          </Button>
        )}
      </header>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        {starting && <p className="text-xs text-muted-foreground">Lecture des pages du site et, si Search Console est relié, de ses données ({SEARCH_RANGE_DAYS[searchRange]} jours et la période d&apos;avant) : quelques secondes. Sans données Search Console, l&apos;analyse part de l&apos;accueil et des pages du sitemap.</p>}

        {lastDone?.summary && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Dernière analyse, {ago(lastDone.finishedAt ?? lastDone.createdAt)}</p>
            <p className="line-clamp-4 text-sm leading-relaxed whitespace-pre-wrap">{lastDone.summary}</p>
            <Link href={`/runs/${lastDone.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline">
              Voir le rapport et les recommandations <ChevronRight className="size-4" aria-hidden />
            </Link>
          </div>
        )}

        {isPending ? null : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune analyse pour l&apos;instant. Compte quelques minutes : Claude lit tout, cherche les concurrents, puis rend son rapport ici.</p>
        ) : (
          <div>
            <h3 className="text-xs font-medium text-muted-foreground">Historique</h3>
            <ul className="divide-y divide-border/60">
              {shown.map((a) => (
                <li key={a.id}>
                  <Link href={`/runs/${a.id}`} className="group flex items-center gap-2.5 rounded py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <RunStatusBadge status={a.status} stopRequested={a.stopRequested} className="w-28 justify-center whitespace-nowrap" />
                    <span className="min-w-0 flex-1 truncate text-muted-foreground group-hover:text-foreground">
                      {ago(a.createdAt)}
                      {a.error ? ` · ${a.error}` : ""}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
            {list.length > SHOWN && (
              <button type="button" onClick={() => setAll((v) => !v)} className="text-xs text-primary underline-offset-2 hover:underline">
                {all ? "Réduire" : `Afficher les ${list.length} dernières`}
              </button>
            )}
          </div>
        )}

        <div className="space-y-1.5 border-t border-border/60 pt-3">
          <Label htmlFor="site-repo-main" className="text-xs font-medium text-muted-foreground">
            Dépôt GitHub du code de ce site (pour confier une recommandation à Claude)
          </Label>
          <SiteRepoSelect siteId={id} id="site-repo-main" />
        </div>
      </div>
    </section>
  );
}

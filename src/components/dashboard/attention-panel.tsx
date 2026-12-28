"use client";

import { CalendarClock, ChevronRight, CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { accountAttention, calmMessage, emailAttention, sortAttention, type AttentionItem } from "@/components/dashboard/attention";
import { Panel } from "@/components/dashboard/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/** Ce qui demande l'attention aujourd'hui : éléments calculés côté serveur + compteurs d'emails. */
export function AttentionPanel({ system, serverState }: { system: AttentionItem[]; serverState: string }) {
  const { data, error, refetch } = useStats();
  // « Maintenant » vit dans un état (rendu pur) et est rafraîchi toutes les 30 s, pour l'âge de la dernière synchro.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const items = sortAttention([...system, ...(data ? [...accountAttention(data.accounts, now), ...emailAttention(data)] : [])]);
  const calm = calmMessage({ items, statsLoaded: !!data, serverState });
  const emailsFailed = !data && !!error;
  const checking = !data && !error;

  return (
    <Panel
      title="À traiter aujourd'hui"
      icon={<CircleAlert />}
      badge={
        items.length > 0 && (
          <span className="rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary">
            {items.length}
            <span className="sr-only"> point{items.length > 1 ? "s" : ""}</span>
          </span>
        )
      }
    >
      {items.length > 0 && (
        <ul className="divide-y divide-border">
          {items.map((item) => {
            const Icon = item.level === "urgent" ? TriangleAlert : CalendarClock;
            return (
              <li key={item.key}>
                <Link href={item.href} className="flex min-h-14 items-center gap-3 px-4 py-2.5 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                  <Icon className={cn("size-5 shrink-0", item.level === "urgent" ? "text-urgent" : "text-warning")} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge variant={item.level === "urgent" ? "urgent" : "warning"}>{item.tag}</Badge>
                      <span className="type-body min-w-0 break-words font-medium">{item.title}</span>
                    </span>
                    {item.detail && <span className="type-caption mt-0.5 line-clamp-2 break-words text-muted-foreground">{item.detail}</span>}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {checking && (
        <div role="status" aria-busy="true" aria-label="Vérification des emails" className="flex min-h-14 items-center gap-3 border-t border-border px-4 first:border-t-0">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      )}
      {emailsFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
          <p className="type-body min-w-0 flex-1 basis-48">Les emails n&apos;ont pas pu être vérifiés.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
            Réessayer
          </Button>
        </div>
      )}
      {calm && (
        <div role="status" className="flex min-h-14 items-center gap-3 px-4 py-3">
          <CircleCheck className="size-6 shrink-0 text-success" aria-hidden />
          <p className="type-body min-w-0">
            <span className="block font-semibold">Rien d&apos;urgent</span>
            <span className="block text-muted-foreground">{calm}</span>
          </p>
        </div>
      )}
      <p className="type-caption border-t border-border bg-surface-sunken px-4 py-2 text-muted-foreground">
        Surveillé ici : le serveur, les actions automatiques des 24 dernières heures, les comptes email, les emails et les tâches de tous les projets non terminés.
      </p>
    </Panel>
  );
}

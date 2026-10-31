"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchSitePolicy } from "../api";
import type { SitePolicyResponse } from "../types";
import { GLOBAL_SETTINGS_HREF, JOURNAL_HREF } from "./logic";
import { OverrideForm } from "./override-form";
import { SiteStatusPanel } from "./status-panel";
import { SuspensionControl } from "./suspension";

const policyKey = (siteId: string) => ["seo", "autopilote", "site-policy", siteId] as const;

const LINK = "inline-flex min-h-9 items-center text-sm font-medium text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11";

/** Contenu chargé : état, suspension, réglages du site et liens. Séparé de la requête pour rester testable. */
export function AutopilotSiteView({
  siteId,
  archived,
  data,
  onData,
}: {
  siteId: string;
  archived: boolean;
  data: SitePolicyResponse;
  onData: (resp: SitePolicyResponse) => void;
}) {
  return (
    <div className="space-y-6">
      <SiteStatusPanel data={data} />
      <div className="space-y-2">
        <SuspensionControl siteId={siteId} paused={data.effective.paused} archived={archived} onChanged={onData} />
        {archived && <p className="text-xs text-muted-foreground">Ce site est archivé : les fusions ne peuvent pas être modifiées.</p>}
      </div>
      <hr className="border-border" />
      <OverrideForm siteId={siteId} data={data} archived={archived} onSaved={onData} />
      <nav aria-label="Autres écrans de l'autopilote" className="flex flex-col gap-x-6 sm:flex-row">
        <Link href={GLOBAL_SETTINGS_HREF} className={LINK}>
          Réglages généraux de l&apos;autopilote
        </Link>
        <Link href={JOURNAL_HREF} className={LINK}>
          Journal des actions
        </Link>
      </nav>
    </div>
  );
}

/** Section « Autopilote » des paramètres d'un site : charge la politique du site puis affiche l'écran. */
export function AutopilotSiteSection({ siteId, archived = false }: { siteId: string; archived?: boolean }) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: policyKey(siteId),
    queryFn: () => fetchSitePolicy(siteId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 0,
    gcTime: 0,
  });

  if (q.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des réglages de l'autopilote" className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full sm:w-56" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (q.isError || !q.data) {
    const message = q.error instanceof Error && q.error.message ? q.error.message : "Les réglages de l'autopilote n'ont pas pu être chargés.";
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
        <Button type="button" variant="outline" className="w-full sm:w-auto pointer-coarse:h-11" disabled={q.isFetching} onClick={() => void q.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  }

  return <AutopilotSiteView siteId={siteId} archived={archived} data={q.data} onData={(resp) => client.setQueryData(policyKey(siteId), resp)} />;
}

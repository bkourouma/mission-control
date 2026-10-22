"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { getAuditSettings } from "./api";
import { AuditSettingsForm } from "./settings-form";

const settingsKey = (siteId: string) => ["seo", "audit", "settings", siteId] as const;

/** Message affichable : celui du serveur ou de la validation, jamais une valeur secrète (la lecture n'en renvoie aucune). */
function loadErrorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Les réglages de l'audit n'ont pas pu être chargés.";
}

/** Section « Audit » des paramètres : charge les réglages puis affiche le formulaire. */
export function AuditSettingsSection({ siteId, archived = false }: { siteId: string; archived?: boolean }) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: settingsKey(siteId),
    queryFn: () => getAuditSettings(siteId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 0,
    gcTime: 0,
  });

  if (q.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des réglages de l'audit" className="space-y-4">
        <Skeleton className="h-9 w-full sm:w-64" />
        <Skeleton className="h-9 w-full sm:w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (q.isError || !q.data) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {loadErrorMessage(q.error)}
        </p>
        <Button type="button" variant="outline" disabled={q.isFetching} onClick={() => void q.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  }

  return <AuditSettingsForm siteId={siteId} initial={q.data} archived={archived} onSaved={(dto) => client.setQueryData(settingsKey(siteId), dto)} />;
}

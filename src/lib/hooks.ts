"use client";

import { useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import type { SyncResult } from "@/lib/email/sync";
import type { EmailDetail, EmailListItem, EmailPage, EmailPatch, StatsDto } from "@/lib/types";

export const STATS_KEY = ["stats"] as const;

/** false sur le serveur ET pendant l'hydratation, true dès que le composant est réellement monté côté navigateur. */
const noopSubscribe = () => () => {};
const useHydrated = () => useSyncExternalStore(noopSubscribe, () => true, () => false);

/**
 * Compteurs + état des comptes, rafraîchis toutes les 15 s (le worker écrit, l'interface relit).
 *
 * Ce cache est partagé par plusieurs composants (barre latérale, pages) qui ne s'hydratent pas au même moment :
 * un composant hydraté « en retard » verrait déjà les données alors que le HTML serveur n'en avait pas
 * (erreur d'hydratation). Tant que l'hydratation n'est pas finie, on se comporte donc comme le serveur.
 */
export function useStats() {
  const hydrated = useHydrated();
  const query = useQuery({ queryKey: STATS_KEY, queryFn: () => api<StatsDto>("/api/stats"), refetchInterval: 15_000 });
  return hydrated ? query : { ...query, data: undefined, isLoading: true as const, isPending: true as const };
}

function applyPatch(items: EmailListItem[], id: string, patch: EmailPatch): EmailListItem[] {
  if (patch.archived) return items.filter((e) => e.id !== id);
  return items.map((e) =>
    e.id === id ? { ...e, ...(patch.isRead !== undefined ? { isRead: patch.isRead } : {}), ...(patch.workflow ? { workflow: patch.workflow } : {}) } : e,
  );
}

/**
 * Modifie un email (lu, archive, « nécessite action »…) avec mise à jour OPTIMISTE : la liste réagit tout de suite,
 * et si le serveur mail refuse, on restaure l'état précédent et on affiche pourquoi.
 */
export function useEmailPatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: EmailPatch }) =>
      api<EmailDetail>(`/api/emails/${id}`, { method: "PATCH", body: patch }),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ["emails"] });
      const snapshot = qc.getQueriesData<InfiniteData<EmailPage>>({ queryKey: ["emails"] });
      qc.setQueriesData<InfiniteData<EmailPage>>({ queryKey: ["emails"] }, (data) =>
        data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: applyPatch(p.items, id, patch) })) } : data,
      );
      return { snapshot };
    },
    onSuccess: (_data, { patch }) => {
      if (patch.archived) toast.success("Message archivé");
    },
    onError: (err, { patch }, ctx) => {
      ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data));
      toast.error(patch.archived ? `L'archivage a échoué : ${err.message}` : err.message);
    },
    onSettled: (_data, _err, { id }) => {
      void qc.invalidateQueries({ queryKey: ["emails"] });
      void qc.invalidateQueries({ queryKey: ["email", id] });
      void qc.invalidateQueries({ queryKey: STATS_KEY });
    },
  });
}

/** Synchronise un ou plusieurs comptes à la demande et annonce le bilan. */
export function useSyncAccounts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => Promise.all(ids.map((id) => api<SyncResult>(`/api/accounts/${id}/sync`, { method: "POST" }))),
    onSuccess: (results) => {
      const failed = results.filter((r) => !r.ok);
      const created = results.reduce((n, r) => n + r.created, 0);
      if (failed.length) toast.error(failed[0].error ?? "La synchronisation a échoué.");
      else if (results.every((r) => r.skipped === "locked")) toast.info("Une synchronisation est déjà en cours.");
      else toast.success(created ? `${created} nouveau${created > 1 ? "x" : ""} message${created > 1 ? "s" : ""}` : "Tout est à jour");
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["emails"] });
      void qc.invalidateQueries({ queryKey: STATS_KEY });
    },
  });
}

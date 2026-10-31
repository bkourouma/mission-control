"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { fetchGlobalPolicy, saveGlobalPolicy } from "../api";
import type { GlobalPolicyResponse } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import { GeneralBanner } from "./general-banner";
import { buildPatch, confirmationFor, hasChanges, policyToForm, validateForm, type FormState, type ImmediateAction } from "./logic";
import { MergeCard } from "./merge-card";
import { PolicyForm } from "./policy-form";
import { SitesList } from "./sites-list";

export const POLICY_QUERY_KEY = ["seo", "autopilote", "politique"] as const;

/** Message affichable d'un échec : celui du serveur (en français), sinon un texte par défaut. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function LoadingSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Chargement des réglages de l'autopilote" className="space-y-4">
      <Skeleton className="h-36 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

/** Contenu chargé : bandeau, fusions, formulaire, sites. Le brouillon du formulaire est indépendant des actions immédiates. */
export function ReglagesContent({ data, onData }: { data: GlobalPolicyResponse; onData: (d: GlobalPolicyResponse) => void }) {
  const initial = useMemo(() => policyToForm(data.policy), [data.policy]);
  const [draft, setDraft] = useState<FormState>(initial);
  const [attempted, setAttempted] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ImmediateAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const immediate = useMutation({
    mutationFn: (action: ImmediateAction) => saveGlobalPolicy(confirmationFor(action).patch),
    onSuccess: (res, action) => {
      onData(res);
      setConfirm(null);
      setActionError(null);
      toast.success(
        action === "cut" ? "Autopilote coupé" : action === "relight" ? "Autopilote rallumé" : action === "suspendMerge" ? "Fusions suspendues" : "Fusions reprises",
      );
    },
    onError: (err) => setActionError(errorMessage(err, "L'action n'a pas pu être enregistrée. Réessayez.")),
  });

  const save = useMutation({
    mutationFn: (patch: ReturnType<typeof buildPatch>) => saveGlobalPolicy(patch),
    onSuccess: (res) => {
      onData(res);
      setDraft(policyToForm(res.policy));
      setAttempted(false);
      setServerError(null);
      toast.success("Réglages de l'autopilote enregistrés");
    },
    // La saisie est conservée : seule l'erreur s'affiche.
    onError: (err) => setServerError(errorMessage(err, "Les réglages n'ont pas pu être enregistrés. Réessayez.")),
  });

  const errors = validateForm(draft);
  const dirty = hasChanges(initial, draft);

  const openConfirm = (action: ImmediateAction) => {
    setActionError(null);
    setConfirm(action);
  };

  const submit = () => {
    setServerError(null);
    if (Object.keys(errors).length > 0) {
      setAttempted(true);
      return;
    }
    const patch = buildPatch(initial, draft);
    if (Object.keys(patch).length > 0) save.mutate(patch);
  };

  return (
    <div className="space-y-6">
      <GeneralBanner state={data.state} mergeState={data.mergeState} busy={immediate.isPending} onAction={openConfirm} />
      <MergeCard policy={data.policy} mergeState={data.mergeState} busy={immediate.isPending} onAction={openConfirm} />
      <PolicyForm
        draft={draft}
        errors={attempted ? errors : {}}
        spentThisMonthUsd={data.spentThisMonthUsd}
        currentAuthMode={data.policy.currentAuthMode}
        authSwitchedAt={data.policy.authSwitchedAt}
        dirty={dirty}
        saving={save.isPending}
        serverError={serverError}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((o) => !o)}
        onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        onSubmit={submit}
        onCancel={() => {
          setDraft(initial);
          setAttempted(false);
          setServerError(null);
        }}
      />
      <section aria-labelledby="sites-titre" className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
        <div>
          <h2 id="sites-titre" className="text-lg font-semibold">
            Vos sites
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Chaque site peut avoir ses propres réglages, qui remplacent ceux-ci.</p>
        </div>
        <SitesList sites={data.sites} mergeState={data.mergeState} state={data.state} />
      </section>
      <ConfirmDialog
        action={confirm}
        busy={immediate.isPending}
        error={actionError}
        onConfirm={() => confirm && immediate.mutate(confirm)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

/** Écran « Réglages de l'autopilote » : charge la politique globale puis affiche le contenu. */
export function ReglagesScreen() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: POLICY_QUERY_KEY,
    queryFn: fetchGlobalPolicy,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });

  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader
        title="Réglages de l'autopilote"
        description="Tout couper, suspendre les fusions et fixer les limites de l'autopilote, en un seul endroit."
      />
      {q.isPending ? (
        <LoadingSkeleton />
      ) : q.isError || !q.data ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(q.error, "Les réglages de l'autopilote n'ont pas pu être chargés.")}
          </p>
          <Button type="button" variant="outline" className="h-10 w-full sm:w-auto" disabled={q.isFetching} onClick={() => void q.refetch()}>
            Réessayer
          </Button>
        </div>
      ) : (
        <ReglagesContent data={q.data} onData={(d) => client.setQueryData(POLICY_QUERY_KEY, d)} />
      )}
    </div>
  );
}

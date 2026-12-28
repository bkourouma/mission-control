"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchGlobalPolicy, saveGlobalPolicy } from "../api";
import type { GlobalPolicyResponse } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import { GeneralBanner } from "./general-banner";
import {
  ACTION_NAMES,
  bannerAction,
  buildPatch,
  confirmationFor,
  freshDraft,
  hasChanges,
  mergeControl,
  policyToForm,
  rebaseDraft,
  savedDraft,
  validateForm,
  type FormState,
  type ImmediateAction,
} from "./logic";
import { MergeCard } from "./merge-card";
import { PolicyForm } from "./policy-form";
import { buttonState, canSend, policyRequests as requests, withCut } from "./policy-requests";
import { SitesList } from "./sites-list";

export const POLICY_QUERY_KEY = ["seo", "autopilote", "politique"] as const;

/** Message affichable d'un échec : celui du serveur (en français), sinon un texte par défaut. */
export function errorMessage(err: unknown, fallback: string): string {
  return messageEchec(err, fallback);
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

/** Le serveur a changé pendant une saisie : elle est conservée, et la personne choisit de la garder ou de repartir du serveur. */
export function ServerChangedNotice({ disabled, onReload }: { disabled: boolean; onReload: () => void }) {
  return (
    <Alert
      variant="info"
      action={
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onReload}>
          Recharger les réglages
        </Button>
      }
    >
      Les réglages ont changé sur le serveur depuis l&apos;ouverture de cette page. Vos modifications non enregistrées sont conservées ; recharger les remplace.
    </Alert>
  );
}

/** La relecture a échoué : l'écran reste utilisable (« Tout couper » compris), mais l'état affiché peut être dépassé. */
export function StaleNotice({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/60 bg-warning/10 px-4 py-3 text-sm">
      <p>L&apos;état affiché est peut-être dépassé : il n&apos;a pas pu être relu.</p>
      <Button type="button" variant="outline" size="sm" loading={retrying} onClick={onRetry}>
        Relire l&apos;état
      </Button>
    </div>
  );
}

/** Affiche la réponse d'une demande. Une lecture commencée avant elle est abandonnée : elle réafficherait l'état d'avant. */
export function showResponse(client: QueryClient, res: GlobalPolicyResponse, crossed: boolean): void {
  void client.cancelQueries({ queryKey: POLICY_QUERY_KEY, exact: true }, { silent: true, revert: false });
  client.setQueryData<GlobalPolicyResponse>(POLICY_QUERY_KEY, (current) => (crossed ? withCut(current, res) : res));
}

/** Contenu chargé : bandeau, fusions, formulaire, sites. Le brouillon du formulaire est indépendant des actions immédiates. */
export function ReglagesContent({
  data,
  onData,
  onReread,
}: {
  data: GlobalPolicyResponse;
  /** `crossed` : une autre demande a croisé celle-ci (seule une coupure est alors affichée). */
  onData: (d: GlobalPolicyResponse, crossed: boolean) => void;
  /** Relit l'état depuis le serveur, à la fin de chaque demande. */
  onReread: () => void;
}) {
  const server = useMemo(() => policyToForm(data.policy), [data.policy]);
  const [form, setForm] = useState(() => freshDraft(server));
  if (form.server !== server) setForm(rebaseDraft(form, server));
  const { base, draft } = form;
  const [attempted, setAttempted] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ImmediateAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Demandes parties et sans réponse. */
  const pending = useSyncExternalStore(requests.subscribe, requests.pending, requests.pending);
  /** Action de la boîte ouverte, lisible à l'arrivée d'une réponse : une réponse tardive ne ferme pas une autre boîte. */
  const shownAction = useRef<ImmediateAction | null>(null);
  /** Faux une fois l'écran quitté : l'échec d'une demande encore en attente est alors annoncé hors de l'écran. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      shownAction.current = null;
    };
  }, []);

  const immediate = useMutation({
    mutationFn: (action: ImmediateAction) => saveGlobalPolicy(confirmationFor(action).patch),
    onSuccess: (_res, action) => {
      if (shownAction.current === action) closeConfirm();
      toast.success(
        action === "cut" ? "Autopilote coupé" : action === "relight" ? "Autopilote rallumé" : action === "suspendMerge" ? "Fusions suspendues" : "Fusions reprises",
      );
    },
    onError: (err, action) => {
      const message = errorMessage(err, "L'action n'a pas pu être enregistrée. Réessayez.");
      if (shownAction.current === action) setActionError(message);
      else toast.error(`${ACTION_NAMES[action]} : ${message}`);
    },
  });

  const save = useMutation({
    mutationFn: ({ patch }: { patch: ReturnType<typeof buildPatch>; sent: FormState }) => saveGlobalPolicy(patch),
    onSuccess: (res, { sent }) => {
      setForm((f) => savedDraft(f, sent, policyToForm(res.policy)));
      setAttempted(false);
      setServerError(null);
      toast.success("Réglages de l'autopilote enregistrés");
    },
    // La saisie est conservée : seule l'erreur s'affiche.
    onError: (err) => {
      const message = errorMessage(err, "Les réglages n'ont pas pu être enregistrés. Réessayez.");
      if (mounted.current) setServerError(message);
      else toast.error(`Réglages de l'autopilote : ${message}`);
    },
  });

  const errors = validateForm(draft);
  const dirty = hasChanges(base, draft);

  const openConfirm = (action: ImmediateAction) => {
    shownAction.current = action;
    setActionError(null);
    setConfirm(action);
  };
  function closeConfirm() {
    shownAction.current = null;
    setActionError(null);
    setConfirm(null);
  }
  const run = (action: ImmediateAction) => {
    if (!canSend(requests.pending(), action)) return;
    setActionError(null);
    void requests.send(action, () => immediate.mutateAsync(action), { apply: onData, reread: onReread });
  };

  const reload = () => {
    setForm(freshDraft(server));
    setAttempted(false);
    setServerError(null);
  };
  const submit = () => {
    setServerError(null);
    if (Object.keys(errors).length > 0) {
      setAttempted(true);
      return;
    }
    const patch = buildPatch(base, draft);
    if (Object.keys(patch).length === 0) return;
    void requests.send("save", () => save.mutateAsync({ patch, sent: draft }), { apply: onData, reread: onReread });
  };

  return (
    <div className="space-y-6">
      <GeneralBanner state={data.state} mergeState={data.mergeState} {...buttonState(pending, bannerAction(data.state))} onAction={openConfirm} />
      <MergeCard policy={data.policy} mergeState={data.mergeState} {...buttonState(pending, mergeControl(data.policy, data.mergeState).action)} onAction={openConfirm} />
      {form.serverChanged && <ServerChangedNotice disabled={pending.has("save")} onReload={reload} />}
      <PolicyForm
        draft={draft}
        errors={attempted ? errors : {}}
        spentThisMonthUsd={data.spentThisMonthUsd}
        currentAuthMode={data.policy.currentAuthMode}
        authSwitchedAt={data.policy.authSwitchedAt}
        dirty={dirty}
        saving={pending.has("save")}
        serverError={serverError}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((o) => !o)}
        onChange={(patch) => setForm((f) => ({ ...f, draft: { ...f.draft, ...patch } }))}
        onSubmit={submit}
        onCancel={reload}
      />
      <section aria-labelledby="sites-titre" className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
        <div>
          <h2 id="sites-titre" className="type-section-title">
            Vos sites
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Chaque site peut avoir ses propres réglages, qui remplacent ceux-ci.</p>
        </div>
        <SitesList sites={data.sites} mergeState={data.mergeState} state={data.state} />
      </section>
      <ConfirmDialog
        action={confirm}
        busy={confirm ? !canSend(pending, confirm) : pending.size > 0}
        error={actionError}
        onConfirm={() => confirm && run(confirm)}
        onCancel={closeConfirm}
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
    <PageShell size="narrow">
      <PageHeader title="Réglages de l'autopilote" description="Tout couper, suspendre les fusions et fixer les limites de l'autopilote, en un seul endroit." />
      {q.isPending ? (
        <LoadingSkeleton />
      ) : !q.data ? (
        <ErrorState
          title="Les réglages n'ont pas pu être chargés"
          description={errorMessage(q.error, "Les réglages de l'autopilote n'ont pas pu être chargés.")}
          retrying={q.isFetching}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <>
          {q.isError && <StaleNotice retrying={q.isFetching} onRetry={() => void q.refetch()} />}
          <ReglagesContent
            data={q.data}
            onData={(d, crossed) => showResponse(client, d, crossed)}
            // Une relecture déjà partie est abandonnée au profit de celle-ci, commencée après la fin de la demande.
            onReread={() => void client.invalidateQueries({ queryKey: POLICY_QUERY_KEY, exact: true })}
          />
        </>
      )}
    </PageShell>
  );
}

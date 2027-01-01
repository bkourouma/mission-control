"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, Mail, Phone, RefreshCw } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import { api } from "@/lib/api-client";
import { SITE_FORM_STATUS, type SiteFormInboxDto, type SiteFormStatus } from "@/lib/crm/site-forms-types";

const leadLabels = { name: "Nom", company: "Organisation", email: "E-mail", phone: "Téléphone", structure: "Structure", volume: "Volume", need: "Besoin exprimé", role: "Rôle" } as const;
const contactLink = buttonVariants({ variant: "outline", size: "sm", className: "h-auto! min-h-8 max-w-full whitespace-normal pointer-coarse:min-h-11" });
const summary = "inline-block cursor-pointer rounded text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:py-3";
const date = (value: string) => new Date(value).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

export function SiteFormInboxView() {
  const params = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const mode = params.get("mode") === "test" ? "test" : "real";
  const sourceId = params.get("sourceId") ?? "";
  const status = params.get("status") ?? "";
  const submissionId = params.get("submissionId") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [reference, setReference] = useState(submissionId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const query = new URLSearchParams({ mode, page: String(page) });
  if (sourceId) query.set("sourceId", sourceId);
  if (status) query.set("status", status);
  if (submissionId) query.set("submissionId", submissionId);
  const inbox = useQuery({ queryKey: ["site-form-inbox", query.toString()], queryFn: () => api<SiteFormInboxDto>(`/api/crm/site-forms?${query}`), refetchInterval: 60000 });
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    router.replace(`/crm/demandes?${next}`);
  };
  const changeStatus = async (id: string, nextStatus: string) => {
    setSaving(id); setError(null);
    try {
      await api(`/api/crm/site-forms/${id}`, { method: "PATCH", body: { status: nextStatus } });
      await queryClient.invalidateQueries({ queryKey: ["site-form-inbox"] });
      toast.success(`Demande marquée « ${SITE_FORM_STATUS[nextStatus as SiteFormStatus] ?? nextStatus} »`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "La demande n'a pas pu être mise à jour.";
      setError(message);
      toast.error(message);
    }
    finally { setSaving(null); }
  };

  const activeCount = [mode === "test", sourceId, status].filter(Boolean).length;
  const hasFilters = activeCount > 0 || Boolean(submissionId);
  const clearFilters = () => { setReference(""); router.replace("/crm/demandes"); };
  const field = "type-caption flex flex-col gap-1 text-muted-foreground";

  return <Page wide>
    <PageHeader title="Demandes des sites" description="Demandes reçues, à lire et à traiter. Une demande n'est pas un prospect qualifié." actions={<Button variant="outline" onClick={() => void inbox.refetch()} loading={inbox.isFetching}><RefreshCw aria-hidden="true" /> {inbox.isFetching ? "Actualisation…" : "Actualiser"}</Button>} />
    <SectionTabs label="Navigation CRM" />
    <FilterBar
      label="Filtrer les demandes"
      collapsible
      activeCount={activeCount}
      className="items-end"
      search={<form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); update("submissionId", reference.trim()); }}>
        <Input aria-label="Identifiant de demande" value={reference} onChange={event => setReference(event.target.value)} placeholder="Identifiant de demande" className="min-w-0" />
        <Button type="submit" variant="secondary">Filtrer</Button>
        {(submissionId || reference) && <Button type="button" variant="ghost" onClick={() => { setReference(""); update("submissionId", ""); }}>Effacer</Button>}
      </form>}
      filters={<>
        <label className={field}>Demandes affichées<NativeSelect aria-label="Demandes affichées" value={mode} onChange={event => update("mode", event.target.value)}><option value="real">Réelles</option><option value="test">Recette uniquement</option></NativeSelect></label>
        <label className={field}>Site<NativeSelect aria-label="Site" value={sourceId} onChange={event => update("sourceId", event.target.value)}><option value="">Tous les sites</option>{inbox.data?.sources.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}</NativeSelect></label>
        <label className={field}>État<NativeSelect aria-label="État" value={status} onChange={event => update("status", event.target.value)}><option value="">Tous les états</option>{Object.entries(SITE_FORM_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect></label>
      </>}
    />
    {mode === "test" && <Alert variant="warning" role="status">Recette : ces demandes de test sont séparées des demandes réelles et ne créent ni conversion, ni prospect, ni notification.</Alert>}
    {inbox.data && (error || inbox.error) && <Alert variant="error" action={<Button size="sm" variant="outline" onClick={() => { setError(null); void inbox.refetch(); }}>Réessayer</Button>}>{error ?? (inbox.error instanceof Error ? inbox.error.message : "Réception indisponible.")}</Alert>}
    {inbox.data && <p role="status" aria-live="polite" className="type-caption text-muted-foreground">{inbox.data.total} demande{inbox.data.total > 1 ? "s" : ""} {mode === "test" ? "de recette" : inbox.data.total > 1 ? "réelles" : "réelle"}</p>}
    {inbox.isPending && <div role="status" aria-busy="true" aria-label="Chargement des demandes" className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-36 w-full rounded-xl" />)}</div>}
    {!inbox.data && inbox.error && <ErrorState title="Impossible de charger les demandes" description={inbox.error instanceof Error ? inbox.error.message : "Réception indisponible."} onRetry={() => void inbox.refetch()} retrying={inbox.isFetching} />}
    {inbox.data?.requests.length === 0 && <EmptyState bordered icon={<Inbox />} title="Aucune demande dans cette sélection" description={hasFilters ? "Effacez les filtres pour revoir toutes les demandes réelles." : "Les demandes envoyées depuis les formulaires de vos sites arrivent ici."} action={hasFilters ? <Button variant="outline" onClick={clearFilters}>Effacer les filtres</Button> : undefined} />}
    <div className="space-y-3">{inbox.data?.requests.map(request => <Card key={request.id}><article data-receipt-id={request.id} data-submission-id={request.submissionId} className="min-w-0 space-y-3 px-(--card-spacing)">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 space-y-1"><h2 className="type-card-title break-words">{request.lead.name} · {request.lead.company}</h2><p className="type-caption break-words text-muted-foreground">{request.source.label} · Reçue le {date(request.receivedAt)}{request.isTest && " · RECETTE"}</p></div><label className={field}>Traitement<NativeSelect aria-label={`Traitement ${request.submissionId}`} value={request.status} disabled={saving === request.id} onChange={event => void changeStatus(request.id, event.target.value)}>{Object.entries(SITE_FORM_STATUS).map(([value, label]) => <option key={value} value={value as SiteFormStatus}>{label}</option>)}</NativeSelect></label></div>
      {(request.lead.email || request.lead.phone) && <p className="flex flex-wrap gap-2">
        {request.lead.email && <a href={`mailto:${request.lead.email}`} className={contactLink}><Mail aria-hidden="true" /> <span className="break-all">{request.lead.email}</span></a>}
        {request.lead.phone && <a href={`tel:${request.lead.phone}`} className={contactLink}><Phone aria-hidden="true" /> {request.lead.phone}</a>}
      </p>}
      <p className="type-caption break-all text-muted-foreground">Identifiant de demande : <span>{request.submissionId}</span></p>
      <details className="text-sm"><summary className={summary}>Voir la demande</summary>
        <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(leadLabels).map(([key, label]) => { const value = request.lead[key as keyof typeof leadLabels]; return value ? <div key={key} className="min-w-0"><dt className="type-caption text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div> : null; })}<div><dt className="type-caption text-muted-foreground">Langue demandée</dt><dd>{request.locale === "en" ? "Anglais" : "Français"}</dd></div></dl>
        <details className="mt-3"><summary className={summary}>Détails techniques</summary><dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-3"><div className="min-w-0"><dt className="type-caption text-muted-foreground">Référence de réception</dt><dd className="break-all">{request.id}</dd></div><div className="min-w-0"><dt className="type-caption text-muted-foreground">Workflow de réception</dt><dd className="break-all">{request.workflowId}</dd></div><div className="min-w-0"><dt className="type-caption text-muted-foreground">Exécution de réception</dt><dd className="break-all">{request.workflowExecutionId}</dd></div></dl></details>
      </details>
    </article></Card>)}</div>
    {inbox.data && inbox.data.total > inbox.data.pageSize && <nav aria-label="Pagination" className="flex items-center justify-between gap-3"><Button variant="outline" disabled={page <= 1} onClick={() => update("page", String(page - 1))}>Précédent</Button><span className="type-caption text-muted-foreground" aria-live="polite">Page {page} sur {Math.max(1, Math.ceil(inbox.data.total / inbox.data.pageSize))}</span><Button variant="outline" disabled={page * inbox.data.pageSize >= inbox.data.total} onClick={() => update("page", String(page + 1))}>Suivant</Button></nav>}
    <p className="type-caption text-muted-foreground">Les recettes sont conservées 7 jours. Les demandes réelles traitées sont conservées 90 jours après leur dernière modification ; les demandes à traiter et en cours restent conservées.</p>
  </Page>;
}

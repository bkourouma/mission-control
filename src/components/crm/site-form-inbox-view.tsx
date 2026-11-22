"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, RefreshCw } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import { SITE_FORM_STATUS, type SiteFormInboxDto, type SiteFormStatus } from "@/lib/crm/site-forms-types";

const leadLabels = { name: "Nom", company: "Organisation", email: "E-mail", phone: "Téléphone", structure: "Structure", volume: "Volume", need: "Besoin exprimé", role: "Rôle" } as const;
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

  return <Page wide>
    <PageHeader icon={<Inbox className="size-6 text-primary" />} title="Demandes des sites" subtitle="Demandes reçues, à lire et à traiter. Une demande n'est pas un prospect qualifié." actions={<Button variant="outline" onClick={() => void inbox.refetch()} disabled={inbox.isFetching}><RefreshCw className={inbox.isFetching ? "size-4 animate-spin" : "size-4"} aria-hidden="true" /> {inbox.isFetching ? "Actualisation…" : "Actualiser"}</Button>} />
    <SectionTabs label="Navigation CRM" items={[{ href: "/crm", label: "Vue d'ensemble", exact: true }, { href: "/crm/demandes", label: "Demandes des sites" }, { href: "/crm/contacts", label: "Prospects" }, { href: "/crm/products", label: "Produits & Services" }]} />
    <div role="search" aria-label="Filtrer les demandes" className="flex flex-wrap gap-3 rounded-xl border border-border bg-card p-3">
      <label className="space-y-1 text-xs text-muted-foreground">Demandes affichées<NativeSelect aria-label="Demandes affichées" value={mode} onChange={event => update("mode", event.target.value)}><option value="real">Réelles</option><option value="test">Recette uniquement</option></NativeSelect></label>
      <label className="space-y-1 text-xs text-muted-foreground">Site<NativeSelect aria-label="Site" value={sourceId} onChange={event => update("sourceId", event.target.value)}><option value="">Tous les sites</option>{inbox.data?.sources.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}</NativeSelect></label>
      <label className="space-y-1 text-xs text-muted-foreground">État<NativeSelect aria-label="État" value={status} onChange={event => update("status", event.target.value)}><option value="">Tous les états</option>{Object.entries(SITE_FORM_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect></label>
      <form className="flex min-w-[14rem] flex-1 items-end gap-2" onSubmit={event => { event.preventDefault(); update("submissionId", reference.trim()); }}><label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">Identifiant de demande<Input aria-label="Identifiant de demande" value={reference} onChange={event => setReference(event.target.value)} placeholder="Identifiant de suivi" /></label><Button type="submit" variant="secondary">Filtrer</Button>{(submissionId || reference) && <Button type="button" variant="ghost" onClick={() => { setReference(""); update("submissionId", ""); }}>Effacer</Button>}</form>
    </div>
    {mode === "test" && <p role="status" className="rounded-lg border border-high/30 bg-high/10 p-3 text-sm">Recette : ces demandes de test sont séparées des demandes réelles et ne créent ni conversion, ni prospect, ni notification.</p>}
    {(error || inbox.error) && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-urgent/10 p-3 text-sm text-urgent"><span>{error ?? (inbox.error instanceof Error ? inbox.error.message : "Réception indisponible.")}</span><Button size="sm" variant="outline" onClick={() => { setError(null); void inbox.refetch(); }}>Réessayer</Button></div>}
    {inbox.isPending && <p role="status" className="text-sm text-muted-foreground">Chargement des demandes…</p>}
    {inbox.data && <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{inbox.data.total} demande{inbox.data.total === 1 ? "" : "s"} {mode === "test" ? "de recette" : "réelle(s)"}</p>}
    {inbox.data?.requests.length === 0 && <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Aucune demande dans cette sélection.</div>}
    <div className="space-y-3">{inbox.data?.requests.map(request => <article key={request.id} data-receipt-id={request.id} data-submission-id={request.submissionId} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 space-y-1"><h2 className="break-words font-semibold">{request.lead.name} · {request.lead.company}</h2><p className="break-words text-xs text-muted-foreground">{request.source.label} · Reçue le {date(request.receivedAt)}{request.isTest && " · RECETTE"}</p></div><label className="space-y-1 text-xs text-muted-foreground">Traitement<NativeSelect aria-label={`Traitement ${request.submissionId}`} value={request.status} disabled={saving === request.id} onChange={event => void changeStatus(request.id, event.target.value)}>{Object.entries(SITE_FORM_STATUS).map(([value, label]) => <option key={value} value={value as SiteFormStatus}>{label}</option>)}</NativeSelect></label></div>
      <p className="break-all text-xs text-muted-foreground">Identifiant de demande : <span>{request.submissionId}</span><br />Référence de réception : <span>{request.id}</span></p>
      <details className="text-sm"><summary className="inline-block cursor-pointer rounded text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:py-2">Voir la demande</summary><dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(leadLabels).map(([key, label]) => { const value = request.lead[key as keyof typeof leadLabels]; return value ? <div key={key} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div> : null; })}<div><dt className="text-xs text-muted-foreground">Langue demandée</dt><dd>{request.locale === "en" ? "Anglais" : "Français"}</dd></div><div className="min-w-0"><dt className="text-xs text-muted-foreground">Workflow de réception</dt><dd className="break-all">{request.workflowId}</dd></div><div className="min-w-0"><dt className="text-xs text-muted-foreground">Exécution de réception</dt><dd className="break-all">{request.workflowExecutionId}</dd></div></dl></details>
    </article>)}</div>
    {inbox.data && inbox.data.total > inbox.data.pageSize && <nav aria-label="Pagination" className="flex items-center justify-between gap-3"><Button variant="outline" disabled={page <= 1} onClick={() => update("page", String(page - 1))}>Précédent</Button><span className="text-xs text-muted-foreground" aria-live="polite">Page {page} sur {Math.max(1, Math.ceil(inbox.data.total / inbox.data.pageSize))}</span><Button variant="outline" disabled={page * inbox.data.pageSize >= inbox.data.total} onClick={() => update("page", String(page + 1))}>Suivant</Button></nav>}
    <p className="text-xs text-muted-foreground">Les recettes sont conservées 7 jours. Les demandes réelles traitées sont conservées 90 jours après leur dernière modification ; les demandes à traiter et en cours restent conservées.</p>
  </Page>;
}

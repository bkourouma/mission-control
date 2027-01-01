"use client";

import { FilePlus2, FileText, Loader2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { LANGUAGE_OPTIONS } from "@/components/seo/keywords-research/location-options";
import { STICKY_ACTION } from "@/components/seo/search-console/sticky-action";
import { TableSortRow } from "@/components/seo/search-console/table-sort-row";
import { pageLabel } from "@/components/seo/rank/url-text";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { FilterBar } from "@/components/ui/toolbar";
import { toast } from "sonner";
import {
  WRITING_DOC_STATUSES,
  WRITING_DOC_STATUS_LABELS,
  WRITING_DOC_TYPES,
  WRITING_DOC_TYPE_LABELS,
  type WritingDocType,
  type WritingDocumentSummary,
} from "@/lib/seo/writing/types";
import { createWritingApi } from "./api-source";
import type { WritingApi, WritingScreenContext } from "./api-types";
import { DemoBanner } from "./demo-banner";
import {
  EMPTY_CREATE_FORM,
  EMPTY_DOCUMENT_FILTERS,
  deletedSiteNotice,
  documentDisplayTitle,
  documentHref,
  filterDocuments,
  hasActiveFilters,
  modifiedText,
  showsSourceUrl,
  sortDocuments,
  sourceText,
  statusBadge,
  typeLabel,
  validateCreateForm,
  wordCountText,
  type CreateFormErrors,
  type CreateFormValues,
  type DocumentFilters,
  type StatusFilter,
  type TypeFilter,
} from "./documents-logic";
import { describeServiceError, errorStatus, isAbortError } from "./service-error";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

type LoadState =
  | { phase: "loading" }
  | { phase: "error"; error: unknown }
  | { phase: "ready"; documents: WritingDocumentSummary[] };

/** Message lisible d'une erreur d'API (jamais de détail technique). */
function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? readableMessage("redaction", errorStatus(error), error.message) : fallback;
}

function StatusBadge({ status }: { status: WritingDocumentSummary["status"] }) {
  const info = statusBadge(status);
  return (
    <Badge variant="outline" className={info.className}>
      <span aria-hidden>{info.symbol}</span>
      {info.label}
    </Badge>
  );
}

export function DocumentsScreen({
  context,
  api,
}: {
  context: WritingScreenContext;
  api?: WritingApi;
}) {
  const defaultApi = useMemo(
    () => createWritingApi(context.siteId),
    [context.siteId],
  );
  const writing = api ?? defaultApi;
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [filters, setFilters] = useState<DocumentFilters>(
    EMPTY_DOCUMENT_FILTERS,
  );
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<WritingDocumentSummary | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Les lignes n'existent qu'après le chargement côté navigateur : lire l'heure ici ne crée pas de décalage avec le rendu serveur.
  const [now] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    writing
      .listDocuments()
      .then((documents) => {
        if (!cancelled) setState({ phase: "ready", documents });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error))
          setState({ phase: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [writing, attempt]);

  const retry = useCallback(() => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const documents = useMemo(
    () => (state.phase === "ready" ? state.documents : []),
    [state],
  );
  const visible = useMemo(
    () => sortDocuments(filterDocuments(documents, filters)),
    [documents, filters],
  );

  const columns = useMemo<DataColumn<WritingDocumentSummary>[]>(
    () => [
      {
        key: "title",
        header: "Titre",
        accessor: (d) => documentDisplayTitle(d),
        render: (d) => {
          const notice = deletedSiteNotice(d);
          return (
            <div className="min-w-0">
              {d.siteId ? (
                <Link
                  href={documentHref(d.siteId, d.id)}
                  className="font-medium underline-offset-2 hover:underline focus-visible:underline"
                >
                  {documentDisplayTitle(d)}
                </Link>
              ) : (
                <span className="font-medium">{documentDisplayTitle(d)}</span>
              )}
              <span className="block break-words text-xs text-muted-foreground md:hidden">
                {d.keyword}
              </span>
              {/* Téléphone : l'essentiel sous le titre, les colonnes correspondantes sont masquées. */}
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground md:hidden">
                <StatusBadge status={d.status} />
                <span>{wordCountText(d.wordCount)}</span>
                <span>{modifiedText(d.updatedAt, now)}</span>
              </span>
              {notice && (
                <span className="block text-xs text-warning">{notice}</span>
              )}
            </div>
          );
        },
        className: "min-w-[10rem]",
      },
      {
        key: "keyword",
        header: "Mot-clé",
        accessor: (d) => d.keyword,
        className: "min-w-32",
        hideOnMobile: true,
      },
      {
        key: "type",
        header: "Type",
        accessor: (d) => typeLabel(d.type),
        hideOnMobile: true,
      },
      {
        key: "status",
        header: "Statut",
        accessor: (d) => statusBadge(d.status).label,
        render: (d) => <StatusBadge status={d.status} />,
        hideOnMobile: true,
      },
      {
        key: "words",
        header: "Mots",
        accessor: (d) => d.wordCount,
        render: (d) => wordCountText(d.wordCount),
        numeric: true,
        className: "whitespace-nowrap",
        hideOnMobile: true,
      },
      {
        key: "modified",
        header: "Dernière modification",
        accessor: (d) => Date.parse(d.updatedAt) || 0,
        render: (d) => (
          <span className="whitespace-nowrap">
            {modifiedText(d.updatedAt, now)}
          </span>
        ),
        csv: (d) => d.updatedAt,
        hideOnMobile: true,
      },
      {
        key: "source",
        header: "Source",
        accessor: (d) => sourceText(d),
        render: (d) =>
          d.sourceUrl ? (
            <span className="block max-w-48 truncate" title={d.sourceUrl}>
              {pageLabel(d.sourceUrl)}
            </span>
          ) : (
            sourceText(d)
          ),
        hideOnMobile: true,
      },
      {
        key: "actions",
        header: "Actions",
        accessor: () => null,
        sortable: false,
        render: (d) => (
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="min-w-9 pointer-coarse:min-w-11"
            title="Supprimer"
            onClick={() => setToDelete(d)}
            aria-label={`Supprimer le document ${documentDisplayTitle(d)}`}
          >
            <Trash2 aria-hidden />
            <span className="hidden 2xl:inline">Supprimer</span>
          </Button>
        ),
      },
    ],
    [now],
  );

  const base = `/seo/${encodeURIComponent(context.siteId)}/redaction`;
  const empty = state.phase === "ready" && documents.length === 0;

  const filterCount = (filters.type !== "all" ? 1 : 0) + (filters.status !== "all" ? 1 : 0);

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        as="h2"
        title="Documents de rédaction"
        description="Vos textes enregistrés, à rouvrir, modifier ou poursuivre."
        actions={
          <>
            {!empty && (
              <Button type="button" onClick={() => setCreating(true)}>
                <FilePlus2 aria-hidden /> Nouveau document
              </Button>
            )}
            <Link href={`${base}/optimiser`} className={buttonVariants({ variant: "outline" })}>
              Optimiser une page existante
            </Link>
          </>
        }
      />

      {writing.demo && (
        <DemoBanner what="Les documents affichés sont des exemples : rien n'est enregistré et aucun appel facturé n'est lancé." />
      )}

      {state.phase === "error" && (
        <ErrorState
          title="Impossible d'afficher vos documents"
          description={describeServiceError(state.error, "ai").message}
          onRetry={retry}
        />
      )}

      {empty ? (
        <EmptyState
          bordered
          headingLevel={3}
          icon={<FileText />}
          title="Aucun document pour le moment"
          description="Ici, vous écrivez vos articles avec l'aide de l'IA et suivez leur avancement. Commencez par le mot-clé que vos clients tapent dans Google."
          action={
            <Button type="button" onClick={() => setCreating(true)}>
              <FilePlus2 aria-hidden /> Écrire un premier contenu
            </Button>
          }
        />
      ) : state.phase !== "error" ? (
        <div className="min-w-0 space-y-3">
          <FilterBar
            collapsible
            // Sur ordinateur, les filtres passent à la ligne plutôt que de sortir du champ.
            className="lg:[&_[data-slot=scroll-row-content]]:w-full lg:[&_[data-slot=scroll-row-content]]:flex-wrap"
            activeCount={filterCount}
            search={
              <Input
                type="search"
                aria-label="Rechercher un document"
                value={filters.query}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, query: e.target.value }))
                }
                placeholder="Rechercher un titre ou un mot-clé"
              />
            }
            filters={
              <>
                <NativeSelect
                  aria-label="Type de document"
                  className="max-lg:w-full lg:w-48"
                  value={filters.type}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      type: e.target.value as TypeFilter,
                    }))
                  }
                >
                  <option value="all">Tous les types</option>
                  {WRITING_DOC_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {WRITING_DOC_TYPE_LABELS[t]}
                    </option>
                  ))}
                </NativeSelect>
                <NativeSelect
                  aria-label="Statut du document"
                  className="max-lg:w-full lg:w-48"
                  value={filters.status}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      status: e.target.value as StatusFilter,
                    }))
                  }
                >
                  <option value="all">Tous les statuts</option>
                  {WRITING_DOC_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {WRITING_DOC_STATUS_LABELS[s]}
                    </option>
                  ))}
                </NativeSelect>
              </>
            }
          />

          <p
            role="status"
            aria-live="polite"
            className="text-xs text-muted-foreground"
          >
            {state.phase === "loading"
              ? "Chargement des documents…"
              : `${visible.length} document${visible.length > 1 ? "s" : ""} sur ${documents.length}`}
          </p>

          <TableSortRow>
            <DataTable
              columns={columns}
              rows={visible}
              getRowId={(d) => d.id}
              defaultSort={{ key: "modified", direction: "desc" }}
              loading={state.phase === "loading"}
              caption="Documents de rédaction"
              className={STICKY_ACTION}
              emptyLabel={
                hasActiveFilters(filters)
                  ? "Aucun document ne correspond à ces filtres."
                  : "Aucun document."
              }
            />
          </TableSortRow>
          {hasActiveFilters(filters) && visible.length === 0 && (
            <Button type="button" variant="outline" onClick={() => setFilters(EMPTY_DOCUMENT_FILTERS)}>
              Effacer les filtres
            </Button>
          )}
        </div>
      ) : null}

      <p className="text-sm text-muted-foreground">
        Pour que l&apos;IA respecte votre activité et votre ton,{" "}
        <Link
          href={`${base}/fiche-site`}
          className="underline underline-offset-2 hover:text-foreground"
        >
          complétez la fiche du site
        </Link>
        .
      </p>

      <CreateDocumentDialog
        open={creating}
        onOpenChange={setCreating}
        api={writing}
        onCreated={(id) => router.push(documentHref(context.siteId, id))}
      />
      <DeleteDocumentDialog
        document={toDelete}
        api={writing}
        onClose={() => setToDelete(null)}
        onDeleted={(id) => {
          setState((s) =>
            s.phase === "ready"
              ? {
                  phase: "ready",
                  documents: s.documents.filter((d) => d.id !== id),
                }
              : s,
          );
          setToDelete(null);
          toast.success("Document supprimé");
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Création                                                                    */
/* -------------------------------------------------------------------------- */

function CreateDocumentDialog({
  open,
  onOpenChange,
  api,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: WritingApi;
  onCreated: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <CreateDocumentForm
          api={api}
          onCreated={onCreated}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Le formulaire est monté à chaque ouverture du dialogue : il repart toujours d'un état vierge. */
function CreateDocumentForm({
  api,
  onCreated,
  onCancel,
}: {
  api: WritingApi;
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const [values, setValues] = useState<CreateFormValues>(EMPTY_CREATE_FORM);
  const [errors, setErrors] = useState<CreateFormErrors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function set<K extends keyof CreateFormValues>(
    key: K,
    value: CreateFormValues[K],
  ) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = validateCreateForm(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const created = await api.createDocument(result.request);
      onCreated(created.id);
    } catch (error) {
      setFailure(
        messageOf(
          error,
          "Le document n'a pas pu être créé. Réessayez dans un instant.",
        ),
      );
      setBusy(false);
    }
  }

  const fieldError = (field: keyof CreateFormValues) =>
    errors[field] ? (
      <p
        id={`${ids}-${field}-error`}
        role="alert"
        className="text-xs text-destructive"
      >
        {errors[field]}
      </p>
    ) : null;
  const describedBy = (field: keyof CreateFormValues) =>
    errors[field] ? `${ids}-${field}-error` : undefined;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Nouveau document</DialogTitle>
        <DialogDescription>
          Indiquez le mot-clé à travailler ; le titre peut être précisé plus
          tard.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} noValidate className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor={`${ids}-keyword`}>Mot-clé cible</Label>
          <p className="text-xs text-muted-foreground">
            Ce que vos clients tapent dans Google pour trouver ce texte.
          </p>
          <Input
            id={`${ids}-keyword`}
            value={values.keyword}
            onChange={(e) => set("keyword", e.target.value)}
            aria-invalid={!!errors.keyword}
            aria-describedby={describedBy("keyword")}
            autoComplete="off"

          />
          {fieldError("keyword")}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${ids}-title`}>Titre (facultatif)</Label>
          <Input
            id={`${ids}-title`}
            value={values.title}
            onChange={(e) => set("title", e.target.value)}
            aria-invalid={!!errors.title}
            aria-describedby={describedBy("title")}

          />
          {fieldError("title")}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${ids}-type`}>Type</Label>
            <NativeSelect
              id={`${ids}-type`}
              value={values.type}
              onChange={(e) => set("type", e.target.value as WritingDocType)}
            >
              {WRITING_DOC_TYPES.map((t) => (
                <option key={t} value={t}>
                  {WRITING_DOC_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
            {fieldError("type")}
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${ids}-lang`}>Langue</Label>
            <NativeSelect
              id={`${ids}-lang`}
              value={values.languageCode}
              onChange={(e) => set("languageCode", e.target.value)}
              aria-describedby={describedBy("languageCode")}
            >
              {LANGUAGE_OPTIONS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </NativeSelect>
            {fieldError("languageCode")}
          </div>
        </div>
        {showsSourceUrl(values.type) && (
          <div className="space-y-1">
            <Label htmlFor={`${ids}-url`}>
              Adresse de la page (facultatif)
            </Label>
            <Input
              id={`${ids}-url`}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={values.sourceUrl}
              onChange={(e) => set("sourceUrl", e.target.value)}
              aria-invalid={!!errors.sourceUrl}
              aria-describedby={describedBy("sourceUrl")}

            />
            {fieldError("sourceUrl")}
          </div>
        )}
        {failure && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
          >
            {failure}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={busy}
          >
            Annuler
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}{" "}
            {busy ? "Création…" : "Créer le document"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Suppression                                                                 */
/* -------------------------------------------------------------------------- */

function DeleteDocumentDialog({
  document: doc,
  api,
  onClose,
  onDeleted,
}: {
  document: WritingDocumentSummary | null;
  api: WritingApi;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  return (
    <Dialog open={!!doc} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        {doc && (
          <DeleteDocumentConfirm
            key={doc.id}
            document={doc}
            api={api}
            onClose={onClose}
            onDeleted={onDeleted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeleteDocumentConfirm({
  document: doc,
  api,
  onClose,
  onDeleted,
}: {
  document: WritingDocumentSummary;
  api: WritingApi;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await api.deleteDocument(doc.id);
      onDeleted(doc.id);
    } catch (error) {
      setFailure(
        messageOf(
          error,
          "Le document n'a pas pu être supprimé. Réessayez dans un instant.",
        ),
      );
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Supprimer ce document ?</DialogTitle>
        <DialogDescription>
          {`« ${documentDisplayTitle(doc)} ». `}
          Cette action est définitive ; les versions sont supprimées avec le
          document.
        </DialogDescription>
      </DialogHeader>
      {failure && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
        >
          {failure}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={busy}
        >
          Annuler
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={confirm}
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Trash2 aria-hidden />
          )}{" "}
          Supprimer définitivement
        </Button>
      </DialogFooter>
    </>
  );
}

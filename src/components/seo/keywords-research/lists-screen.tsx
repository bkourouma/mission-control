"use client";

import { ChevronRight, FolderOpen, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import { MAX_LIST_NAME_LENGTH, type KeywordListSummary } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { createKeywordsApi } from "./api-source";
import type { KeywordsApi, KeywordsScreenContext } from "./api-types";
import { ListDetail } from "./list-detail";
import {
  EMPTY_LIST_FILTERS,
  LIST_SORT_OPTIONS,
  allListTags,
  deleteConfirmation,
  describeListError,
  filterLists,
  listSummaryText,
  listsCountLabel,
  sortLists,
  validateListForm,
  type ListFilters,
  type ListSort,
} from "./lists-logic";
import { TagEditor } from "./tag-editor";

type LoadState = { kind: "loading" } | { kind: "ready"; lists: KeywordListSummary[] } | { kind: "error"; error: unknown };

interface FormErrors {
  name: string | null;
  tags: string | null;
  general: string | null;
}

const NO_ERRORS: FormErrors = { name: null, tags: null, general: null };

function TagChips({ tags }: { tags: readonly string[] }) {
  if (tags.length === 0) return null;
  return (
    <ul aria-label="Étiquettes" className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <li key={tag}>
          <Badge variant="secondary">{tag}</Badge>
        </li>
      ))}
    </ul>
  );
}

/** Nom et étiquettes d'une liste (création ou modification) avec leurs erreurs. */
function ListForm({
  idPrefix,
  name,
  tags,
  errors,
  busy,
  submitLabel,
  onNameChange,
  onTagsChange,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  name: string;
  tags: string[];
  errors: FormErrors;
  busy: boolean;
  submitLabel: string;
  onNameChange: (name: string) => void;
  onTagsChange: (tags: string[]) => void;
  onSubmit: () => void;
  onCancel?: () => void;
}) {
  const nameId = `${idPrefix}-name`;
  return (
    <form
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit();
      }}
      className="min-w-0 space-y-3"
    >
      <div className="space-y-1.5">
        <label htmlFor={nameId} className="text-sm font-medium">
          Nom de la liste
        </label>
        <Input
          id={nameId}
          name="name"
          value={name}
          maxLength={MAX_LIST_NAME_LENGTH + 20}
          autoComplete="off"
          placeholder="Ex. : Idées de blog"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${nameId}-error` : undefined}
          onChange={(e) => onNameChange(e.target.value)}
        />
        {errors.name && (
          <p id={`${nameId}-error`} role="alert" className="text-sm text-destructive">
            {errors.name}
          </p>
        )}
      </div>
      <TagEditor tags={tags} onChange={onTagsChange} label="Étiquettes (facultatif)" error={errors.tags} />
      {errors.general && (
        <p role="alert" className="text-sm text-destructive">
          {errors.general}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Enregistrement…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Annuler
          </Button>
        )}
      </div>
    </form>
  );
}

/** Erreurs d'un formulaire de liste à partir de la validation locale ou de la réponse de l'API. */
function errorsFromApi(error: unknown): FormErrors {
  const view = describeListError(error);
  return view.field === "name" ? { ...NO_ERRORS, name: view.message } : { ...NO_ERRORS, general: view.message };
}

/**
 * Écran Listes : création, renommage, étiquettes et suppression des listes de mots-clés, filtre par texte et par
 * étiquette, ouverture du détail d'une liste (sous la liste, ou à droite sur grand écran).
 */
export function ListsScreen({ context, api }: { context: KeywordsScreenContext; api?: KeywordsApi }) {
  const defaultApi = useMemo(() => createKeywordsApi(context.siteId), [context.siteId]);
  const keywords = api ?? defaultApi;
  const uid = useId();

  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [filters, setFilters] = useState<ListFilters>(EMPTY_LIST_FILTERS);
  const [sort, setSort] = useState<ListSort>("recent");
  const [openId, setOpenId] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newTags, setNewTags] = useState<string[]>([]);
  const [newErrors, setNewErrors] = useState<FormErrors>(NO_ERRORS);
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editErrors, setEditErrors] = useState<FormErrors>(NO_ERRORS);
  const [saving, setSaving] = useState(false);

  // Formulaire « Nouvelle liste » : déplié d'office tant qu'il n'y a aucune liste, replié ensuite pour montrer les listes d'abord.
  const [newOpen, setNewOpen] = useState<boolean | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    keywords
      .listLists()
      .then((lists) => {
        if (!cancelled) setLoad({ kind: "ready", lists });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setLoad((current) => (current.kind === "ready" ? current : { kind: "error", error }));
      });
    return () => {
      cancelled = true;
    };
  }, [keywords, reloadKey]);

  function updateLists(update: (lists: KeywordListSummary[]) => KeywordListSummary[]) {
    setLoad((current) => (current.kind === "ready" ? { kind: "ready", lists: update(current.lists) } : current));
  }

  async function createList() {
    const checked = validateListForm(newName, newTags);
    if (!checked.ok) {
      setNewErrors({ name: checked.nameError, tags: checked.tagsError, general: null });
      return;
    }
    setCreating(true);
    setNewErrors(NO_ERRORS);
    try {
      const created = await keywords.createList(checked.input);
      updateLists((lists) => [created, ...lists]);
      toast.success(`Liste « ${created.name} » créée`);
      setNewName("");
      setNewTags([]);
    } catch (error) {
      if (!isAbortError(error)) setNewErrors(errorsFromApi(error));
    } finally {
      setCreating(false);
    }
  }

  function startEditing(list: KeywordListSummary) {
    setEditingId(list.id);
    setEditName(list.name);
    setEditTags(list.tags);
    setEditErrors(NO_ERRORS);
  }

  async function saveEditing(list: KeywordListSummary) {
    const checked = validateListForm(editName, editTags, "update");
    if (!checked.ok) {
      setEditErrors({ name: checked.nameError, tags: checked.tagsError, general: null });
      return;
    }
    setSaving(true);
    setEditErrors(NO_ERRORS);
    try {
      const updated = await keywords.updateList(list.id, checked.input);
      updateLists((lists) => lists.map((l) => (l.id === list.id ? updated : l)));
      setEditingId(null);
      toast.success("Liste enregistrée");
    } catch (error) {
      if (!isAbortError(error)) setEditErrors(errorsFromApi(error));
    } finally {
      setSaving(false);
    }
  }

  // Un échec est relancé : la confirmation reste ouverte et affiche le message.
  async function deleteList(list: KeywordListSummary) {
    await keywords.deleteList(list.id);
    updateLists((lists) => lists.filter((l) => l.id !== list.id));
    if (openId === list.id) setOpenId(null);
    toast.success(`Liste « ${list.name} » supprimée`);
  }

  // Le détail s'ouvre sous les listes (hors très grand écran) : on l'amène à la vue.
  useEffect(() => {
    if (openId) detailRef.current?.scrollIntoView({ block: "nearest" });
  }, [openId]);

  const all = useMemo(() => (load.kind === "ready" ? load.lists : []), [load]);
  const tagChoices = useMemo(() => allListTags(all), [all]);
  const shown = useMemo(() => sortLists(filterLists(all, filters), sort), [all, filters, sort]);
  const hasFilter = filters.query.trim() !== "" || filters.tag !== "";
  const now = new Date();

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        as="h2"
        title="Listes de mots-clés"
        description="Retrouvez vos listes de mots-clés enregistrées, organisées avec des étiquettes, avec les chiffres relevés à l’ajout."
      />

      {keywords.demo && <DemoBanner what="Les listes affichées sont fictives et restent en mémoire de cette page : rien n’est enregistré." />}

      <details
        open={newOpen ?? (load.kind === "ready" && all.length === 0)}
        onToggle={(e) => setNewOpen(e.currentTarget.open)}
        className="group min-w-0 rounded-xl border border-border bg-card"
      >
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-3 type-card-title outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
          Nouvelle liste
        </summary>
        <div className="px-3 pb-3 sm:px-4 sm:pb-4">
        <ListForm
          idPrefix={`${uid}-new`}
          name={newName}
          tags={newTags}
          errors={newErrors}
          busy={creating}
          submitLabel="Créer la liste"
          onNameChange={(value) => {
            setNewName(value);
            if (newErrors.name || newErrors.general) setNewErrors((e) => ({ ...e, name: null, general: null }));
          }}
          onTagsChange={(tags) => {
            setNewTags(tags);
            if (newErrors.tags) setNewErrors((e) => ({ ...e, tags: null }));
          }}
          onSubmit={() => void createList()}
        />
        </div>
      </details>

      {load.kind === "loading" && (
        <div role="status" aria-busy="true" className="space-y-3">
          <p className="text-sm text-muted-foreground">Chargement des listes…</p>
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      )}

      {load.kind === "error" && (
        <div className="space-y-2">
          <ServiceNotice error={load.error} service="labs" siteId={context.siteId} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoad({ kind: "loading" });
              setReloadKey((k) => k + 1);
            }}
          >
            Réessayer
          </Button>
        </div>
      )}

      {load.kind === "ready" && all.length === 0 && (
        <EmptyState
          bordered
          headingLevel={3}
          title="Aucune liste pour l’instant"
          description="Une liste range les mots-clés à travailler. Créez-en une ci-dessus, par exemple « Idées de blog », puis ajoutez-y des mots-clés depuis l’écran Idées."
        />
      )}

      {load.kind === "ready" && all.length > 0 && (
        <div className={cn("grid min-w-0 items-start gap-4", openId && "2xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]")}>
          <section aria-label="Vos listes" className="min-w-0 space-y-3">
            <FilterBar
              collapsible
              activeCount={filters.tag !== "" ? 1 : 0}
              search={
                <Input
                  type="search"
                  aria-label="Rechercher une liste"
                  value={filters.query}
                  placeholder="Rechercher une liste"
                  onChange={(e) => setFilters((current) => ({ ...current, query: e.target.value }))}
                />
              }
              filters={
                <div className="flex flex-col gap-3 lg:w-0 lg:min-w-full lg:flex-row lg:flex-wrap lg:items-center lg:gap-2">
                  <NativeSelect className="max-lg:w-full lg:w-52" aria-label="Étiquette" value={filters.tag} onChange={(e) => setFilters((current) => ({ ...current, tag: e.target.value }))}>
                    <option value="">Toutes les étiquettes</option>
                    {tagChoices.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect className="max-lg:w-full lg:w-52" aria-label="Tri" value={sort} onChange={(e) => setSort(e.target.value as ListSort)}>
                    {LIST_SORT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              }
            />

            <p role="status" className="text-sm font-medium tabular-nums">
              {listsCountLabel(shown.length, all.length)}
            </p>

            {shown.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                Aucune liste ne correspond à ce filtre.{" "}
                {hasFilter && (
                  <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setFilters(EMPTY_LIST_FILTERS)}>
                    Effacer le filtre
                  </button>
                )}
              </p>
            ) : (
              <ul className="space-y-3">
                {shown.map((list) => {
                  const open = openId === list.id;
                  return (
                    <li key={list.id} className={cn("min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4", open ? "border-primary/60" : "border-border")}>
                      {editingId === list.id ? (
                        <ListForm
                          idPrefix={`${uid}-edit-${list.id}`}
                          name={editName}
                          tags={editTags}
                          errors={editErrors}
                          busy={saving}
                          submitLabel="Enregistrer"
                          onNameChange={(value) => {
                            setEditName(value);
                            if (editErrors.name || editErrors.general) setEditErrors((e) => ({ ...e, name: null, general: null }));
                          }}
                          onTagsChange={setEditTags}
                          onSubmit={() => void saveEditing(list)}
                          onCancel={() => setEditingId(null)}
                        />
                      ) : (
                        <>
                          <div className="min-w-0 space-y-1.5">
                            <h3 className="break-words text-base font-semibold tracking-tight">{list.name}</h3>
                            <p className="text-sm text-muted-foreground">{listSummaryText(list, now)}</p>
                            <TagChips tags={list.tags} />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={open ? "secondary" : "outline"}
                              aria-expanded={open}
                              onClick={() => setOpenId(open ? null : list.id)}
                            >
                              <FolderOpen aria-hidden />
                              {open ? "Fermer" : "Ouvrir"}
                              <span className="sr-only"> la liste {list.name}</span>
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => startEditing(list)}>
                              <Pencil aria-hidden />
                              Modifier
                              <span className="sr-only"> la liste {list.name}</span>
                            </Button>
                            <ConfirmDialog
                              destructive
                              trigger={
                                <Button type="button" size="sm" variant="destructive" onClick={() => setEditingId(null)}>
                                  <Trash2 aria-hidden />
                                  Supprimer
                                  <span className="sr-only"> la liste {list.name}</span>
                                </Button>
                              }
                              title={`Supprimer la liste « ${list.name} » ?`}
                              description={deleteConfirmation()}
                              confirmLabel="Supprimer la liste"
                              errorMessage={(error) => describeListError(error).message}
                              onConfirm={() => deleteList(list)}
                            />
                          </div>
                        </>
                      )}

                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {openId && (
            <div ref={detailRef} className="min-w-0 scroll-mt-4">
              <ListDetail
                key={openId}
                api={keywords}
                context={context}
                listId={openId}
                onClose={() => setOpenId(null)}
                onChanged={() => setReloadKey((k) => k + 1)}
              />
            </div>
          )}
        </div>
      )}

    </div>
  );
}

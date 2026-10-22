"use client";

import { FolderOpen, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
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
        <li key={tag} className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-xs">
          {tag}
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
          className="pointer-coarse:h-10"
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

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
    setDeletingId(null);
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
    } catch (error) {
      if (!isAbortError(error)) setEditErrors(errorsFromApi(error));
    } finally {
      setSaving(false);
    }
  }

  async function deleteList(list: KeywordListSummary) {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await keywords.deleteList(list.id);
      updateLists((lists) => lists.filter((l) => l.id !== list.id));
      setDeletingId(null);
      if (openId === list.id) setOpenId(null);
    } catch (error) {
      if (!isAbortError(error)) setDeleteError(describeListError(error).message);
    } finally {
      setDeleteBusy(false);
    }
  }

  const all = useMemo(() => (load.kind === "ready" ? load.lists : []), [load]);
  const tagChoices = useMemo(() => allListTags(all), [all]);
  const shown = useMemo(() => sortLists(filterLists(all, filters), sort), [all, filters, sort]);
  const hasFilter = filters.query.trim() !== "" || filters.tag !== "";
  const now = new Date();

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        title="Listes de mots-clés"
        description="Retrouvez vos listes de mots-clés enregistrées, organisées avec des étiquettes, avec les chiffres relevés à l’ajout."
      />

      {keywords.demo && <DemoBanner what="Les listes affichées sont fictives et restent en mémoire de cette page : rien n’est enregistré." />}

      <Panel title="Nouvelle liste">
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
      </Panel>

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
        <section aria-label="Aucune liste" className="space-y-1 rounded-xl border border-dashed border-border p-4 sm:p-6">
          <h2 className="text-base font-semibold">Aucune liste pour l’instant</h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Créez une première liste ci-dessus, par exemple « Idées de blog ». Vous pourrez y ajouter des mots-clés depuis l’écran Idées, puis les
            classer avec des étiquettes et les exporter.
          </p>
        </section>
      )}

      {load.kind === "ready" && all.length > 0 && (
        <div className={cn("grid min-w-0 items-start gap-4", openId && "lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]")}>
          <section aria-label="Vos listes" className="min-w-0 space-y-3">
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_11rem] lg:grid-cols-1 xl:grid-cols-[minmax(0,1fr)_10rem_11rem]">
              <div className="min-w-0 space-y-1">
                <label htmlFor={`${uid}-filter`} className="text-xs font-medium text-muted-foreground">
                  Rechercher une liste
                </label>
                <Input
                  id={`${uid}-filter`}
                  type="search"
                  value={filters.query}
                  placeholder="Nom ou étiquette"
                  onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                  className="pointer-coarse:h-10"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <label htmlFor={`${uid}-tag`} className="text-xs font-medium text-muted-foreground">
                  Étiquette
                </label>
                <NativeSelect id={`${uid}-tag`} value={filters.tag} onChange={(e) => setFilters((f) => ({ ...f, tag: e.target.value }))}>
                  <option value="">Toutes</option>
                  {tagChoices.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="min-w-0 space-y-1">
                <label htmlFor={`${uid}-sort`} className="text-xs font-medium text-muted-foreground">
                  Tri
                </label>
                <NativeSelect id={`${uid}-sort`} value={sort} onChange={(e) => setSort(e.target.value as ListSort)}>
                  {LIST_SORT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>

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
                              variant={open ? "secondary" : "default"}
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
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              onClick={() => {
                                setDeletingId(list.id);
                                setDeleteError(null);
                                setEditingId(null);
                              }}
                            >
                              <Trash2 aria-hidden />
                              Supprimer
                              <span className="sr-only"> la liste {list.name}</span>
                            </Button>
                          </div>
                        </>
                      )}

                      {deletingId === list.id && (
                        <div role="group" aria-label={`Confirmer la suppression de ${list.name}`} className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                          <p className="text-sm">{deleteConfirmation(list.name)}</p>
                          {deleteError && (
                            <p role="alert" className="text-sm text-destructive">
                              {deleteError}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="destructive" disabled={deleteBusy} onClick={() => void deleteList(list)}>
                              {deleteBusy ? "Suppression…" : "Supprimer la liste"}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" disabled={deleteBusy} onClick={() => setDeletingId(null)}>
                              Annuler
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {openId && (
            <div className="min-w-0">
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

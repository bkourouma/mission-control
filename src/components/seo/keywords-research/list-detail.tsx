"use client";

import { Download, Pencil, PenLine, Search, Sparkles, Trash2, TrendingUp, X } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useId, useState } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MAX_NOTE_LENGTH, type HandoffTarget, type KeywordListItemDto } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import type { KeywordHandoffResult, KeywordListDetail, KeywordsApi, KeywordsScreenContext } from "./api-types";
import { DifficultyBadge } from "./difficulty-badge";
import { downloadBlob } from "./export-dialog";
import { INDICATOR_HELP } from "./explorer-logic";
import { IntentBadge } from "./intent-badge";
import { formatCpcUsd, formatVolume } from "./keyword-format";
import {
  LIST_COLUMNS,
  describeListError,
  figuresDateLabel,
  filterItems,
  keywordCountLabel,
  listExportFileName,
  listExportRequest,
  noteToSave,
  replaceItem,
  validateNote,
  withoutItem,
  type ListColumn,
  type ListExportFormat,
} from "./lists-logic";
import { isInternalHref } from "./strategy-logic";
import { TagEditor } from "./tag-editor";

type LoadState = { kind: "loading" } | { kind: "ready"; detail: KeywordListDetail } | { kind: "error"; error: unknown };

const mobileClass = (column: ListColumn) => (column.hideOnMobile ? "hidden md:table-cell" : undefined);

const LIST_HELP: Record<string, "volume" | "difficulty" | "intent" | "cpc"> = { volume: "volume", difficulty: "difficulty", intent: "intent", cpc: "cpc" };

/** Modification des étiquettes et de la note d'un mot-clé de la liste. */
function ItemEditor({
  item,
  saving,
  error,
  onSave,
  onCancel,
}: {
  item: KeywordListItemDto;
  saving: boolean;
  error: string | null;
  onSave: (input: { tags: string[]; note: string | null }) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [tags, setTags] = useState(item.tags);
  const [note, setNote] = useState(item.note ?? "");
  const noteError = validateNote(note);
  return (
    <form
      aria-label={`Modifier « ${item.keyword} »`}
      className="min-w-0 space-y-3 rounded-lg border border-border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (noteError) return;
        onSave({ tags, note: noteToSave(note) });
      }}
    >
      <TagEditor tags={tags} onChange={setTags} label={`Étiquettes de « ${item.keyword} »`} />
      <div className="space-y-1.5">
        <label htmlFor={`${uid}-note`} className="text-sm font-medium">
          Note
        </label>
        <Input
          id={`${uid}-note`}
          value={note}
          maxLength={MAX_NOTE_LENGTH + 50}
          aria-invalid={noteError ? true : undefined}
          aria-describedby={noteError ? `${uid}-note-error` : undefined}
          placeholder="Ex. : à traiter en premier"
          onChange={(e) => setNote(e.target.value)}
          className="pointer-coarse:h-10"
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {note.length} / {MAX_NOTE_LENGTH}
        </p>
        {noteError && (
          <p id={`${uid}-note-error`} role="alert" className="text-sm text-destructive">
            {noteError}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={saving || noteError !== null}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

/**
 * Détail d'une liste : mots-clés avec leurs chiffres figés à l'ajout (volume, difficulté, intention, CPC, date),
 * étiquettes et note modifiables, retrait avec confirmation, export CSV / XLSX et envoi vers le suivi ou la rédaction.
 * Sur téléphone, les colonnes secondaires sont masquées.
 */
export function ListDetail({
  api,
  context,
  listId,
  onClose,
  onChanged,
}: {
  api: KeywordsApi;
  context: KeywordsScreenContext;
  listId: string;
  onClose: () => void;
  /** Appelée après un retrait de mot-clé, pour mettre à jour le nombre de mots-clés de la liste affichée ailleurs. */
  onChanged?: () => void;
}) {
  const uid = useId();
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [itemError, setItemError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ListExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<{ result: KeywordHandoffResult | null; error: unknown } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getList(listId)
      .then((detail) => {
        if (!cancelled) setLoad({ kind: "ready", detail });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setLoad({ kind: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [api, listId, reloadKey]);

  function setItems(update: (items: KeywordListItemDto[]) => KeywordListItemDto[]) {
    setLoad((current) => {
      if (current.kind !== "ready") return current;
      const items = update(current.detail.items);
      return { kind: "ready", detail: { list: { ...current.detail.list, itemCount: items.length }, items } };
    });
  }

  async function saveItem(item: KeywordListItemDto, input: { tags: string[]; note: string | null }) {
    setBusyId(item.id);
    setItemError(null);
    try {
      const updated = await api.updateItem(listId, item.id, input);
      setItems((items) => replaceItem(items, updated));
      setEditingId(null);
    } catch (error) {
      if (!isAbortError(error)) setItemError(describeListError(error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function removeItem(item: KeywordListItemDto) {
    setBusyId(item.id);
    setItemError(null);
    try {
      await api.removeItem(listId, item.id);
      setItems((items) => withoutItem(items, item.id));
      setRemovingId(null);
      onChanged?.();
    } catch (error) {
      if (!isAbortError(error)) setItemError(describeListError(error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function exportList(format: ListExportFormat, listName: string) {
    setExporting(format);
    setExportError(null);
    try {
      const file = await api.exportKeywords(listExportRequest(listId, format));
      downloadBlob(file.blob, file.fileName || listExportFileName(format, listName, new Date().toISOString().slice(0, 10)));
    } catch (error) {
      if (!isAbortError(error)) setExportError(describeListError(error).message);
    } finally {
      setExporting(null);
    }
  }

  async function sendItem(item: KeywordListItemDto, to: HandoffTarget) {
    setBusyId(item.id);
    setHandoff(null);
    try {
      const result = await api.sendHandoff({ to, keyword: item.keyword, locationCode: item.locationCode, languageCode: item.languageCode });
      setHandoff({ result, error: null });
    } catch (error) {
      if (!isAbortError(error)) setHandoff({ result: null, error });
    } finally {
      setBusyId(null);
    }
  }

  if (load.kind === "loading") {
    return (
      <section aria-label="Détail de la liste" aria-busy="true" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <p role="status" className="text-sm text-muted-foreground">
          Chargement de la liste…
        </p>
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-32" />
      </section>
    );
  }

  if (load.kind === "error") {
    return (
      <section aria-label="Détail de la liste" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <ServiceNotice error={load.error} service="labs" siteId={context.siteId} />
        <div className="flex flex-wrap gap-2">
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
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Fermer
          </Button>
        </div>
      </section>
    );
  }

  const { list, items } = load.detail;
  const visible = filterItems(items, query);
  const filterId = `${uid}-filter`;
  const hasFilter = query.trim() !== "";

  return (
    <section aria-label={`Détail de la liste ${list.name}`} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold tracking-tight">{list.name}</h2>
          <p className="text-sm text-muted-foreground">{keywordCountLabel(items.length)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={exporting !== null || items.length === 0} onClick={() => void exportList("csv", list.name)}>
            <Download aria-hidden />
            {exporting === "csv" ? "Export…" : "Exporter en CSV"}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={exporting !== null || items.length === 0} onClick={() => void exportList("xlsx", list.name)}>
            <Download aria-hidden />
            {exporting === "xlsx" ? "Export…" : "Exporter en XLSX"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            <X aria-hidden />
            Fermer
          </Button>
        </div>
      </header>

      <div aria-live="polite" className="space-y-2 empty:hidden">
        {exportError && (
          <p role="alert" className="text-sm text-destructive">
            {exportError}
          </p>
        )}
        {itemError && (
          <p role="alert" className="text-sm text-destructive">
            {itemError}
          </p>
        )}
        {handoff?.error ? <ServiceNotice error={handoff.error} service="ai" siteId={context.siteId} /> : null}
        {handoff?.result && (
          <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <span className="min-w-0">{handoff.result.message}</span>
            {isInternalHref(handoff.result.href) && (
              <Link href={handoff.result.href} className="font-medium text-info underline underline-offset-2">
                Ouvrir
              </Link>
            )}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <div className="relative w-full min-w-0 sm:w-72">
          <label htmlFor={filterId} className="sr-only">
            Filtrer les mots-clés de la liste
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id={filterId}
            type="search"
            value={query}
            placeholder="Filtrer par mot-clé, étiquette ou note"
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8 pointer-coarse:h-10"
          />
        </div>
      )}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          Cette liste est vide. Ajoutez-y des mots-clés depuis l’écran Idées : sélectionnez des lignes, puis « Ajouter à une liste ».
        </p>
      ) : (
        <div className="max-w-full overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{`Mots-clés de la liste ${list.name}, avec les chiffres figés à la date de leur ajout`}</caption>
            <thead className="bg-card shadow-[0_1px_0_var(--border)]">
              <tr>
                {LIST_COLUMNS.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn("px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground", column.numeric ? "text-right" : "text-left", mobileClass(column))}
                  >
                    {column.label}
                    {column.key in LIST_HELP && (
                      <InfoTip label={column.label} text={INDICATOR_HELP[LIST_HELP[column.key]]} className="ml-1 align-middle" />
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr className="border-t border-border">
                  <td colSpan={LIST_COLUMNS.length} className="px-3 py-8 text-center text-sm text-muted-foreground">
                    {hasFilter ? `Aucun mot-clé ne correspond à « ${query.trim()} ».` : "Cette liste est vide. Ajoutez des mots-clés depuis les Idées ou l’Explorateur."}
                  </td>
                </tr>
              )}
              {visible.map((item) => {
                const busy = busyId === item.id;
                return (
                  <Fragment key={item.id}>
                  <tr className="border-t border-border align-top">
                    <td className="min-w-0 px-3 py-2">
                      <span className="break-words font-medium">{item.keyword}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">{figuresDateLabel(item)}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatVolume(item.data?.volume ?? null)}</td>
                    <td className="px-3 py-2">
                      <DifficultyBadge value={item.data?.difficulty ?? null} />
                    </td>
                    <td className="hidden px-3 py-2 md:table-cell">
                      <IntentBadge intent={item.data?.intent ?? null} />
                    </td>
                    <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{formatCpcUsd(item.data?.cpc ?? null)}</td>
                    <td className="hidden px-3 py-2 text-xs whitespace-nowrap text-muted-foreground md:table-cell">{figuresDateLabel(item)}</td>
                    <td className="hidden min-w-0 px-3 py-2 md:table-cell">
                      {item.tags.length > 0 && (
                        <ul aria-label="Étiquettes" className="flex flex-wrap gap-1">
                          {item.tags.map((tag) => (
                            <li key={tag} className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-xs">
                              {tag}
                            </li>
                          ))}
                        </ul>
                      )}
                      {item.note && <p className="mt-1 max-w-56 break-words text-xs text-muted-foreground">{item.note}</p>}
                      {item.tags.length === 0 && !item.note && <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Modifier les étiquettes et la note de ${item.keyword}`}
                          title="Modifier"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(item.id);
                            setRemovingId(null);
                            setItemError(null);
                          }}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Suivre les positions de ${item.keyword}`}
                          title="Suivre les positions"
                          disabled={busy}
                          onClick={() => void sendItem(item, "tracking")}
                        >
                          <TrendingUp aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Rédiger un contenu pour ${item.keyword}`}
                          title="Rédiger un contenu"
                          disabled={busy}
                          onClick={() => void sendItem(item, "writing")}
                        >
                          <PenLine aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Ajouter ${item.keyword} au blog du superviseur`}
                          title="Ajouter au blog (Superviseur)"
                          disabled={busy}
                          onClick={() => void sendItem(item, "supervisor_blog")}
                        >
                          <Sparkles aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Retirer ${item.keyword} de la liste`}
                          title="Retirer de la liste"
                          disabled={busy}
                          onClick={() => {
                            setRemovingId(item.id);
                            setEditingId(null);
                            setItemError(null);
                          }}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {editingId === item.id && (
                    <tr className="border-t border-border bg-muted/20">
                      <td colSpan={LIST_COLUMNS.length} className="px-3 py-3">
                        <ItemEditor
                          item={item}
                          saving={busy}
                          error={itemError}
                          onSave={(input) => void saveItem(item, input)}
                          onCancel={() => {
                            setEditingId(null);
                            setItemError(null);
                          }}
                        />
                      </td>
                    </tr>
                  )}
                  {removingId === item.id && (
                    <tr className="border-t border-border bg-muted/20">
                      <td colSpan={LIST_COLUMNS.length} className="px-3 py-3">
                        <div role="group" aria-label={`Confirmer le retrait de ${item.keyword}`} className="flex flex-wrap items-center gap-3">
                          <p className="min-w-0 text-sm">Retirer « {item.keyword} » de la liste ? Il reste dans le suivi des positions s’il y figure.</p>
                          <div className="flex gap-2">
                            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void removeItem(item)}>
                              {busy ? "Retrait…" : "Retirer"}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemovingId(null)}>
                              Annuler
                            </Button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Les chiffres sont ceux relevés à l’ajout du mot-clé à la liste (date indiquée), pas des chiffres du jour.</p>
    </section>
  );
}

"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { MAX_LIST_NAME_LENGTH, type AddListItemInput, type KeywordListSummary } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import type { KeywordsApi } from "./api-types";
import { addItemsInBatches, addResultMessage, describeAddError, validateNewList } from "./ideas-actions-logic";

/** Bilan transmis à `onDone` quand l'ajout est terminé. */
export interface AddToListDone {
  listId: string;
  listName: string;
  added: number;
  skipped: number;
  /** « 18 ajoutés, 2 déjà dans la liste » */
  message: string;
}

export type AddListMode = "existing" | "new";

/** Contenu du dialogue, sans état propre ni portail : tout vient des propriétés (facile à rendre et à tester). */
export interface AddToListFormProps {
  loading: boolean;
  loadError: unknown | null;
  lists: readonly KeywordListSummary[];
  mode: AddListMode;
  listId: string;
  name: string;
  tagsText: string;
  nameError: string | null;
  tagsError: string | null;
  busy: boolean;
  error: unknown | null;
  result: string | null;
  siteId?: string;
  onModeChange: (mode: AddListMode) => void;
  onListChange: (id: string) => void;
  onNameChange: (name: string) => void;
  onTagsChange: (text: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

function ErrorView({ error, siteId }: { error: unknown; siteId?: string }) {
  const view = describeAddError(error);
  if (view.kind === "service") return <ServiceNotice error={error} service="labs" siteId={siteId} />;
  return (
    <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
      {view.message}
    </p>
  );
}

export function AddToListForm(props: AddToListFormProps) {
  const { loading, lists, mode, busy, result } = props;
  const uid = useId();
  const noList = !loading && !props.loadError && lists.length === 0;
  const effectiveMode: AddListMode = noList ? "new" : mode;
  const done = result !== null;
  const canSubmit = !busy && !done && !loading && (effectiveMode === "new" ? props.name.trim().length > 0 : props.listId !== "");

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) props.onSubmit();
      }}
      aria-busy={busy || loading}
    >
      {loading && (
        <div role="status" aria-label="Chargement de vos listes" className="space-y-2">
          <Skeleton className="h-8 rounded-lg" />
          <p className="text-sm text-muted-foreground">Chargement de vos listes…</p>
        </div>
      )}

      {props.loadError !== null && !loading && (
        <div className="space-y-2">
          <ErrorView error={props.loadError} siteId={props.siteId} />
          <p className="text-sm text-muted-foreground">Vous pouvez tout de même créer une nouvelle liste ci-dessous.</p>
        </div>
      )}

      {noList && !props.loadError && (
        <p role="status" className="text-sm text-muted-foreground">
          Vous n’avez pas encore de liste : créez-en une.
        </p>
      )}

      {!loading && (
        <fieldset className="min-w-0 space-y-3" disabled={busy || done}>
          <legend className="sr-only">Destination</legend>
          {lists.length > 0 && (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Type de destination">
              {(
                [
                  ["existing", "Une liste existante"],
                  ["new", "Une nouvelle liste"],
                ] as const
              ).map(([value, label]) => (
                <label
                  key={value}
                  className={cn(
                    "inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm pointer-coarse:min-h-10",
                    effectiveMode === value ? "border-primary bg-primary/10 font-medium" : "border-border",
                  )}
                >
                  <input
                    type="radio"
                    name={`${uid}-mode`}
                    value={value}
                    checked={effectiveMode === value}
                    onChange={() => props.onModeChange(value)}
                    className="size-4 accent-primary"
                  />
                  {label}
                </label>
              ))}
            </div>
          )}

          {effectiveMode === "existing" && lists.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-list`}>Liste</Label>
              <NativeSelect id={`${uid}-list`} value={props.listId} onChange={(event) => props.onListChange(event.target.value)}>
                <option value="">Choisissez une liste…</option>
                {lists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name} ({new Intl.NumberFormat("fr-FR").format(list.itemCount)})
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}

          {effectiveMode === "new" && (
            <div className="min-w-0 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-name`}>Nom de la liste</Label>
                <Input
                  id={`${uid}-name`}
                  value={props.name}
                  maxLength={MAX_LIST_NAME_LENGTH + 20}
                  autoComplete="off"
                  aria-invalid={props.nameError ? true : undefined}
                  aria-describedby={props.nameError ? `${uid}-name-err` : undefined}
                  onChange={(event) => props.onNameChange(event.target.value)}
                  placeholder="Ex. : Idées blog printemps"
                />
                {props.nameError && (
                  <p id={`${uid}-name-err`} role="alert" className="text-sm text-destructive">
                    {props.nameError}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-tags`}>Étiquettes (facultatif)</Label>
                <Input
                  id={`${uid}-tags`}
                  value={props.tagsText}
                  autoComplete="off"
                  aria-invalid={props.tagsError ? true : undefined}
                  aria-describedby={`${uid}-tags-help${props.tagsError ? ` ${uid}-tags-err` : ""}`}
                  onChange={(event) => props.onTagsChange(event.target.value)}
                  placeholder="Ex. : blog, printemps"
                />
                <p id={`${uid}-tags-help`} className="text-xs text-muted-foreground">
                  Séparez les étiquettes par des virgules (20 au plus).
                </p>
                {props.tagsError && (
                  <p id={`${uid}-tags-err`} role="alert" className="text-sm text-destructive">
                    {props.tagsError}
                  </p>
                )}
              </div>
            </div>
          )}
        </fieldset>
      )}

      {props.error !== null && <ErrorView error={props.error} siteId={props.siteId} />}

      {result !== null && (
        <p role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
          <span aria-hidden>✓ </span>
          {result}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
          {done ? "Fermer" : "Annuler"}
        </Button>
        {!done && (
          <Button type="submit" disabled={!canSubmit}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {busy ? "Ajout en cours…" : effectiveMode === "new" ? "Créer la liste et ajouter" : "Ajouter"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

/**
 * Dialogue « Ajouter à une liste » : charge les listes du site, puis ajoute les éléments par lots à la liste choisie
 * ou à une liste créée à la volée. Tout est désactivé pendant l’envoi.
 */
function AddToListDialogOpen({
  api,
  items,
  onClose,
  onDone,
  siteId,
}: {
  api: KeywordsApi;
  items: AddListItemInput[];
  onClose: () => void;
  onDone?: (done: AddToListDone) => void;
  siteId?: string;
}) {
  const [lists, setLists] = useState<KeywordListSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown | null>(null);
  const [mode, setMode] = useState<AddListMode>("existing");
  const [listId, setListId] = useState("");
  const [name, setName] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [result, setResult] = useState<string | null>(null);

  // Chargement des listes à l'ouverture (le dialogue est monté à chaque ouverture : le formulaire repart de zéro).
  useEffect(() => {
    let cancelled = false;
    api
      .listLists()
      .then((found) => {
        if (cancelled) return;
        setLists(found);
        setMode(found.length > 0 ? "existing" : "new");
      })
      .catch((e: unknown) => {
        if (cancelled || isAbortError(e)) return;
        setLists([]);
        setMode("new");
        setLoadError(e);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function submit() {
    setError(null);
    setNameError(null);
    setTagsError(null);
    let target: { id: string; name: string };
    const creating = mode === "new" || lists.length === 0;
    if (creating) {
      const checked = validateNewList(name, tagsText);
      if (!checked.ok) {
        setNameError(checked.nameError);
        setTagsError(checked.tagsError);
        return;
      }
      setBusy(true);
      try {
        const created = await api.createList(checked.input);
        target = { id: created.id, name: created.name };
        // La liste existe maintenant : en cas d'échec de l'ajout, on réessaie sur elle sans la recréer (sinon : 409).
        setLists((current) => [{ id: created.id, name: created.name, tags: created.tags, itemCount: created.itemCount, updatedAt: created.updatedAt }, ...current]);
        setListId(created.id);
        setMode("existing");
      } catch (e) {
        setBusy(false);
        if (!isAbortError(e)) setError(e);
        return;
      }
    } else {
      const found = lists.find((list) => list.id === listId);
      if (!found) return;
      target = { id: found.id, name: found.name };
      setBusy(true);
    }

    const listTarget = target;
    const outcome = await addItemsInBatches((batch) => api.addItems(listTarget.id, batch), items);
    setBusy(false);
    if (outcome.error !== null) {
      if (outcome.added > 0 || outcome.skipped > 0) {
        const view = describeAddError(outcome.error);
        const reason = view.kind === "message" ? view.message : "Le service est indisponible.";
        setError(new Error(`${addResultMessage(outcome.added, outcome.skipped)} avant l’interruption. ${reason}`));
      } else {
        setError(outcome.error);
      }
      return;
    }
    const message = `${addResultMessage(outcome.added, outcome.skipped)} — liste « ${target.name} ».`;
    setResult(message);
    onDone?.({ listId: target.id, listName: target.name, added: outcome.added, skipped: outcome.skipped, message });
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Ajouter à une liste</DialogTitle>
          <DialogDescription>
            {new Intl.NumberFormat("fr-FR").format(items.length)} {items.length > 1 ? "mots-clés" : "mot-clé"} à enregistrer avec leurs chiffres actuels. Les mots-clés déjà présents dans la liste sont ignorés.
          </DialogDescription>
        </DialogHeader>
        <AddToListForm
          loading={loading}
          loadError={loadError}
          lists={lists}
          mode={mode}
          listId={listId}
          name={name}
          tagsText={tagsText}
          nameError={nameError}
          tagsError={tagsError}
          busy={busy}
          error={error}
          result={result}
          siteId={siteId}
          onModeChange={setMode}
          onListChange={setListId}
          onNameChange={setName}
          onTagsChange={setTagsText}
          onSubmit={() => void submit()}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Dialogue « Ajouter à une liste » : monté seulement à l'ouverture, donc remis à zéro à chaque fois. */
export function AddToListDialog(props: {
  api: KeywordsApi;
  items: AddListItemInput[];
  open: boolean;
  onClose: () => void;
  onDone?: (done: AddToListDone) => void;
  siteId?: string;
}) {
  const { open, ...rest } = props;
  return open ? <AddToListDialogOpen {...rest} /> : null;
}

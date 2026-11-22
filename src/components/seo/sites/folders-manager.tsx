"use client";

import { ArrowDown, ArrowUp, Check, FolderOpen, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import type { FolderDto, SiteDto } from "@/lib/seo/sites-types";

const BASE = "/api/seo/sites/folders";
/** Nombre de noms de sites montrés en petit sous le nom du dossier. */
const PREVIEW_COUNT = 3;

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Gestion des dossiers : créer, renommer, réordonner (Monter / Descendre) et supprimer. */
export function FoldersManager({ initialFolders, sites }: { initialFolders: FolderDto[]; sites: SiteDto[] }) {
  const router = useRouter();
  const [folders, setFolders] = useState<FolderDto[]>(initialFolders);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [toDelete, setToDelete] = useState<FolderDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sitesByFolder = useMemo(() => {
    const map = new Map<string, SiteDto[]>();
    for (const s of sites) if (s.folderId) map.set(s.folderId, [...(map.get(s.folderId) ?? []), s]);
    return map;
  }, [sites]);
  // Un site dont le dossier vient d'être supprimé compte déjà dans « Sans dossier » (avant le rafraîchissement).
  const unfiledCount = useMemo(() => {
    const ids = new Set(folders.map((f) => f.id));
    return sites.filter((s) => !s.folderId || !ids.has(s.folderId)).length;
  }, [sites, folders]);

  /** Exécute une requête : état occupé, message d'erreur en français, puis rafraîchissement des données serveur. */
  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Une erreur est survenue.";
      setError(message);
      toast.error(message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    const ok = await run(async () => {
      const created = await api<FolderDto>(BASE, { method: "POST", body: { name } });
      setFolders((prev) => [...prev, created]);
      toast.success(`Dossier « ${created.name} » créé`);
    });
    if (ok) setNewName("");
  };

  const startEdit = (f: FolderDto) => {
    setEditingId(f.id);
    setEditName(f.name);
    setError(null);
  };
  const cancelEdit = () => setEditingId(null);

  const saveEdit = async (f: FolderDto) => {
    const name = editName.trim();
    if (!name || name === f.name) return cancelEdit();
    const ok = await run(async () => {
      const renamed = await api<FolderDto>(`${BASE}/${f.id}`, { method: "PATCH", body: { name } });
      setFolders((prev) => prev.map((x) => (x.id === f.id ? { ...x, name: renamed.name } : x)));
      toast.success(`Dossier renommé en « ${renamed.name} »`);
    });
    if (ok) cancelEdit();
  };

  const onEditKey = (e: KeyboardEvent<HTMLInputElement>, f: FolderDto) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void saveEdit(f);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEdit();
    }
  };

  const move = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= folders.length) return;
    const previous = folders;
    const next = [...folders];
    [next[index], next[target]] = [next[target], next[index]];
    setFolders(next); // mise à jour optimiste
    const ok = await run(async () => {
      setFolders(await api<FolderDto[]>(`${BASE}/ordre`, { method: "PUT", body: { ids: next.map((f) => f.id) } }));
    });
    if (!ok) setFolders(previous);
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    const f = toDelete;
    const ok = await run(async () => {
      await api(`${BASE}/${f.id}`, { method: "DELETE" });
      setFolders((prev) => prev.filter((x) => x.id !== f.id));
      toast.success(`Dossier « ${f.name} » supprimé`);
    });
    if (ok) setToDelete(null);
  };

  const iconBtn = "text-muted-foreground hover:text-foreground pointer-coarse:size-10";

  return (
    <div className="space-y-4">
      <form onSubmit={create} className="flex gap-2">
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nom du nouveau dossier"
          aria-label="Nom du nouveau dossier"
          maxLength={60}
          disabled={busy}
          className="min-w-0 flex-1 pointer-coarse:h-10"
        />
        <Button type="submit" disabled={busy || !newName.trim()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          Ajouter
        </Button>
      </form>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {folders.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center">
          <FolderOpen className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">Aucun dossier pour l&apos;instant</p>
          <p className="max-w-prose text-sm text-muted-foreground">Créez un premier dossier ci-dessus, par exemple par activité ou par marque, puis rangez-y vos sites.</p>
        </div>
      )}

      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {folders.map((f, i) => {
          const inFolder = sitesByFolder.get(f.id) ?? [];
          const preview = inFolder.slice(0, PREVIEW_COUNT).map((s) => s.name);
          const more = inFolder.length - preview.length;
          const editing = editingId === f.id;
          return (
            <li key={f.id} className="flex items-center gap-2 px-3 py-2 pointer-coarse:py-3">
              <div className="min-w-0 flex-1">
                {editing ? (
                  <Input
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => onEditKey(e, f)}
                    aria-label={`Nouveau nom du dossier « ${f.name} »`}
                    maxLength={60}
                    disabled={busy}
                    className="pointer-coarse:h-10"
                  />
                ) : (
                  <>
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className="truncate text-sm font-medium">{f.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(f.siteCount, "site", "sites")}</span>
                    </p>
                    {preview.length > 0 && (
                      <p className="truncate text-xs text-muted-foreground">
                        {preview.join(", ")}
                        {more > 0 && ` et ${more} de plus`}
                      </p>
                    )}
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center">
                {editing ? (
                  <>
                    <Button variant="ghost" size="icon-sm" className={iconBtn} onClick={() => void saveEdit(f)} disabled={busy} aria-label={`Enregistrer le nom du dossier « ${f.name} »`}>
                      <Check aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className={iconBtn} onClick={cancelEdit} disabled={busy} aria-label="Annuler le renommage">
                      <X aria-hidden />
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="ghost" size="icon-sm" className={iconBtn} onClick={() => void move(i, -1)} disabled={busy || i === 0} aria-label={`Monter le dossier « ${f.name} »`} title="Monter">
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className={iconBtn} onClick={() => void move(i, 1)} disabled={busy || i === folders.length - 1} aria-label={`Descendre le dossier « ${f.name} »`} title="Descendre">
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className={iconBtn} onClick={() => startEdit(f)} disabled={busy} aria-label={`Renommer le dossier « ${f.name} »`} title="Renommer">
                      <Pencil aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-destructive pointer-coarse:size-10" onClick={() => setToDelete(f)} disabled={busy} aria-label={`Supprimer le dossier « ${f.name} »`} title="Supprimer">
                      <Trash2 aria-hidden />
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
        <li className="flex items-center gap-2 bg-muted/30 px-3 py-2 pointer-coarse:py-3">
          <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-medium text-muted-foreground">Sans dossier</span>
            <span className="text-xs text-muted-foreground tabular-nums">{plural(unfiledCount, "site", "sites")}</span>
          </p>
        </li>
      </ul>

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && !busy && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer le dossier « {toDelete?.name} » ?</DialogTitle>
            <DialogDescription>
              {(toDelete?.siteCount ?? 0) > 1
                ? `Ses ${toDelete?.siteCount} sites ne seront pas supprimés : ils passeront dans « Sans dossier ».`
                : (toDelete?.siteCount ?? 0) === 1
                  ? "Son site ne sera pas supprimé : il passera dans « Sans dossier »."
                  : "Ce dossier ne contient aucun site."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)} disabled={busy}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

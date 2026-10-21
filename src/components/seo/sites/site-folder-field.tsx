"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api-client";
import type { FolderDto, SiteDto } from "@/lib/seo/sites-types";
import { Field } from "./field";

/** Choix du dossier d'un site (enregistrement séparé : PATCH { folderId }). */
export function SiteFolderField({
  siteId,
  folders,
  folderId,
  onSaved,
}: {
  siteId: string;
  folders: FolderDto[];
  folderId: string | null;
  onSaved?: (site: SiteDto) => void;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(folderId ?? "");
  const [value, setValue] = useState(folderId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const site = await api<SiteDto>(`/api/seo/sites/${siteId}`, { method: "PATCH", body: { folderId: value } });
      setSaved(site.folderId ?? "");
      setValue(site.folderId ?? "");
      toast.success("Modifications enregistrées");
      onSaved?.(site);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        id="dossier-select"
        label="Dossier du site"
        error={error}
        hint={folders.length === 0 ? "Vous n'avez pas encore de dossier : créez-en un pour ranger vos sites." : "Les dossiers rangent les sites sur la page Projets."}
        className="max-w-md"
      >
        <NativeSelect id="dossier-select" value={value} disabled={busy} onChange={(e) => setValue(e.target.value)}>
          <option value="">Sans dossier</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || value === saved}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Enregistrer
        </Button>
        <Link href="/seo/dossiers" className="rounded-sm text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-2">
          Gérer les dossiers
        </Link>
      </div>
    </form>
  );
}

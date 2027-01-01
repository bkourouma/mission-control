"use client";

import { Download, File, FileImage, FileText, Loader2, Paperclip } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { formatBytes } from "@/lib/format";
import type { AttachmentDto } from "@/lib/types";

function iconFor(mime: string) {
  if (mime.startsWith("image/")) return FileImage;
  if (mime.startsWith("text/") || mime === "application/pdf") return FileText;
  return File;
}

/** Liste des pièces jointes. Le fichier n'est récupéré chez Gmail / le serveur IMAP qu'au clic. */
export function Attachments({ emailId, items }: { emailId: string; items: AttachmentDto[] }) {
  const [busy, setBusy] = useState<number | null>(null);
  if (!items.length) return null;

  const download = async (a: AttachmentDto) => {
    setBusy(a.index);
    try {
      const res = await fetch(`/api/emails/${emailId}/attachments/${a.index}`, { cache: "no-store" });
      if (!res.ok) {
        const message = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
        toast.error(message ?? "Téléchargement impossible. Réessayez dans un instant.");
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = a.filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`« ${a.filename} » téléchargé`);
    } catch {
      toast.error("Téléchargement impossible : vérifiez votre connexion, puis réessayez.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Pièces jointes" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Paperclip className="size-3.5" aria-hidden /> {items.length} pièce{items.length > 1 ? "s" : ""} jointe{items.length > 1 ? "s" : ""}
      </h3>
      <ul className="flex flex-wrap gap-2">
        {items.map((a) => {
          const Icon = iconFor(a.mimeType);
          return (
            <li key={a.index} className="min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => void download(a)}
                disabled={busy !== null}
                aria-busy={busy === a.index}
                className="group flex max-w-72 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-left outline-none transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:py-3"
                aria-label={`Télécharger ${a.filename}${a.size ? ` (${formatBytes(a.size)})` : ""}`}
              >
                <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{a.filename}</span>
                  {a.size > 0 && <span className="block text-xs text-muted-foreground">{formatBytes(a.size)}</span>}
                </span>
                {busy === a.index ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <Download className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

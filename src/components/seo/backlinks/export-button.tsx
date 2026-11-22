"use client";

import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { BacklinksExportType } from "@/lib/seo/backlinks/export";
import { cn } from "@/lib/utils";
import { EXPORT_DEFAULT_LABEL, exportUrl } from "./table-logic";

/** Lien de téléchargement CSV (le serveur construit le fichier). */
export function ExportButton({ siteId, type, label, className }: { siteId: string; type: BacklinksExportType; label?: string; className?: string }) {
  return (
    <a href={exportUrl(siteId, type)} download className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-10", className)}>
      <Download aria-hidden /> {label ?? EXPORT_DEFAULT_LABEL}
    </a>
  );
}

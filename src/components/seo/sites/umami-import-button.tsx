"use client";

import { DatabaseZap, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { umamiImportFailure } from "@/components/seo/trafic/umami-message";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import type { UmamiImportResult } from "@/lib/seo/sites-types";
import { summarizeImport } from "./site-form-logic";

/** Importe les sites d'Umami (nom et domaine repris, sans doublon) puis ouvre le premier site concerné. */
export function UmamiImportButton({
  className,
  variant = "outline",
  onDone,
}: {
  className?: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  onDone?: (result: UmamiImportResult) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const result = await api<UmamiImportResult>("/api/seo/sites/import-umami", { method: "POST" });
      const { message, tone } = summarizeImport(result);
      if (tone === "success") toast.success(message);
      else if (tone === "warning") toast.warning(message);
      else toast.info(message);
      onDone?.(result);
      if (result.configured && result.redirectSiteId) router.push(`/seo/${result.redirectSiteId}`);
      else router.refresh();
    } catch (err) {
      // Umami injoignable (502) ou autre refus : la page reste utilisable.
      toast.error(umamiImportFailure((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant={variant} className={className} disabled={busy} aria-busy={busy} onClick={() => void run()}>
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <DatabaseZap aria-hidden />}
      {busy ? "Import en cours…" : "Importer depuis Umami"}
    </Button>
  );
}

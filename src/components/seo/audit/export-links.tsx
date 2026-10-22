import { FileDown, Printer } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ExportLinkProps = { siteId: string; auditId?: string | null; className?: string };

/** Adresse avec le paramètre `audit` seulement si un audit précis est demandé. */
export function auditExportHref(path: string, auditId?: string | null): string {
  return auditId ? `${path}?audit=${encodeURIComponent(auditId)}` : path;
}

const BUTTON = cn(buttonVariants({ variant: "outline" }), "h-8 pointer-coarse:h-10");

/** Lien de téléchargement du CSV de tous les problèmes de l'audit (dernier audit réussi si `auditId` est absent). */
export function ProblemsCsvLink({ siteId, auditId, className }: ExportLinkProps) {
  return (
    <a href={auditExportHref(`/api/seo/${encodeURIComponent(siteId)}/audit/export/problemes`, auditId)} download className={cn(BUTTON, className)}>
      <FileDown aria-hidden />
      Exporter les problèmes (CSV)
    </a>
  );
}

/** Lien vers la synthèse imprimable (page à imprimer ou à enregistrer en PDF), dans un nouvel onglet. */
export function PrintSummaryLink({ siteId, auditId, className }: ExportLinkProps) {
  return (
    <Link
      href={auditExportHref(`/seo/${encodeURIComponent(siteId)}/audit/synthese`, auditId)}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(BUTTON, className)}
    >
      <Printer aria-hidden />
      Synthèse imprimable (PDF)
    </Link>
  );
}

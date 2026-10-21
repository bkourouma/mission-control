import type { ReactNode } from "react";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { cn } from "@/lib/utils";
import { pageLabel } from "./url-text";

/** Bloc d'un écran Positions : carte avec en-tête de section (h2) et description. Utilisable côté serveur comme côté client. */
export function Panel({ title, description, actions, children, className }: { title: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", className)}>
      <SectionHeader as="h2" title={title} description={description} actions={actions} />
      {children}
    </section>
  );
}

/** Adresse d'une page du site : chemin lisible, adresse complète en infobulle ; « — » si absente. Longues adresses coupées sans déborder. */
export function PageUrl({ url, className }: { url: string | null | undefined; className?: string }) {
  if (!url) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={url} className={cn("break-all", className)}>
      {pageLabel(url)}
    </span>
  );
}

/** Texte coloré selon le signe d'une variation (positif = bon). Le signe ou une flèche doit toujours accompagner le texte : jamais la couleur seule. */
export function ToneText({ value, invert, children, className }: { value: number | null; invert?: boolean; children: ReactNode; className?: string }) {
  const tone = value === null || value === 0 ? "" : (value > 0) !== !!invert ? "text-ok" : "text-urgent";
  return <span className={cn("tabular-nums", tone, className)}>{children}</span>;
}

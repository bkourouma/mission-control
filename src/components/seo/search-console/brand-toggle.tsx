"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { brandModeParam, withBrandParam, type BrandMode } from "@/lib/seo/gsc-brand";
import { cn } from "@/lib/utils";

const ITEMS: ReadonlyArray<{ value: BrandMode; label: string }> = [
  { value: "all", label: "Tout" },
  { value: "brand", label: "Marque" },
  { value: "nonbrand", label: "Hors marque" },
];

/**
 * Bascule Tout / Marque / Hors marque. Le mode vient de l'URL (`marque`, lu côté serveur) : un changement remplace l'URL sans défilement
 * et conserve `periode`, `comparer` et `onglet`. Sans terme enregistré, la bascule est désactivée et une phrase explique quoi faire.
 */
export function BrandToggle({ mode, hasTerms, siteId }: { mode: BrandMode; hasTerms: boolean; siteId?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function select(next: BrandMode) {
    if (next === mode) return;
    const query = withBrandParam(searchParams, next).toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  }

  return (
    <div className="min-w-0 space-y-1">
      <div role="group" aria-label="Type de requêtes" aria-busy={pending} className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
        {ITEMS.map((item) => {
          const active = item.value === mode;
          const disabled = !hasTerms && item.value !== "all";
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              data-brand-param={brandModeParam(item.value) ?? "tout"}
              onClick={() => select(item.value)}
              className={cn(
                "rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:py-2",
                active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {!hasTerms ? (
        siteId ? (
          <p className="text-xs text-muted-foreground">
            Aucun terme de marque n&apos;est enregistré.{" "}
            <Link href={`/seo/${encodeURIComponent(siteId)}/parametres#termes-de-marque`} className="font-medium text-foreground underline underline-offset-2">
              Ajoutez-en dans les paramètres
            </Link>{" "}
            pour séparer ces recherches.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Aucun terme de marque n&apos;est enregistré : ajoutez-en dans le panneau « Termes de marque » ci-dessous pour séparer ces recherches.</p>
        )
      ) : null}
    </div>
  );
}

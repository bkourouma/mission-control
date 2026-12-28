"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { withBrandParam, type BrandMode } from "@/lib/seo/gsc-brand";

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
      <div aria-busy={pending}>
        <SegmentedControl
          label="Type de requêtes"
          value={mode}
          onValueChange={select}
          options={ITEMS.map((item) => ({ ...item, disabled: !hasTerms && item.value !== "all" }))}
        />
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

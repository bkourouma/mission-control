"use client";

import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Tabs, tabPanelProps, useTabIds } from "@/components/seo/ui/tabs";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { CENTRE_VUES, VUE_DESCRIPTIONS, VUE_LABELS, vueHref, type CentreVue } from "./vues";

/** Coquille du centre (marges, titre, onglets) ; la vue active vient de l'adresse (`?vue=`). Le panneau actif est passé en enfant. */
export function CentreTabs({ vue, children }: { vue: CentreVue; children: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const base = useTabIds();
  const items = CENTRE_VUES.map((v) => ({ value: v, label: VUE_LABELS[v] }));
  return (
    <PageShell size="wide" className="gap-4 md:gap-5">
      <PageHeader title="Superviseur SEO" description={VUE_DESCRIPTIONS[vue]} />
      <Tabs
        base={base}
        label="Vues du superviseur"
        items={items}
        value={vue}
        onChange={(v) => router.push(vueHref(v, new URLSearchParams(searchParams.toString())), { scroll: false })}
        // Les cinq onglets passent à la ligne sur téléphone : aucun ne doit rester hors champ.
        className="max-w-full sm:w-fit [&_[data-slot=scroll-row-content]]:w-full [&_[data-slot=scroll-row-content]]:min-w-0 [&_[role=tablist]]:flex-wrap"
      />
      <div {...tabPanelProps(base, vue)} className="min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
        {children}
      </div>
    </PageShell>
  );
}

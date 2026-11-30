"use client";

import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Tabs, tabPanelProps, useTabIds } from "@/components/seo/ui/tabs";
import { CENTRE_VUES, VUE_LABELS, vueHref, type CentreVue } from "./vues";

/** Barre d'onglets du centre ; la vue active vient de l'adresse (`?vue=`). Le panneau actif est passé en enfant. */
export function CentreTabs({ vue, children }: { vue: CentreVue; children: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const base = useTabIds();
  const items = CENTRE_VUES.map((v) => ({ value: v, label: VUE_LABELS[v] }));
  return (
    <div className="flex flex-col gap-4">
      {/* Les recommandations ont déjà leur titre de page (h1 « Superviseur SEO ») ; les autres vues en reçoivent un, masqué. */}
      {vue !== "recommandations" ? <h1 className="sr-only">Superviseur SEO</h1> : null}
      <Tabs
        base={base}
        label="Vues du superviseur"
        items={items}
        value={vue}
        onChange={(v) => router.push(vueHref(v, new URLSearchParams(searchParams.toString())), { scroll: false })}
        className="self-start"
      />
      <div {...tabPanelProps(base, vue)} className="outline-none">
        {children}
      </div>
    </div>
  );
}

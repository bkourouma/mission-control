"use client";

import { usePathname } from "next/navigation";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { siteCrumbs } from "./site-crumbs-logic";

/** Position dans le module : « Projets › site › section (› sous-onglet) ». */
export function SiteCrumbs({ siteId, siteName, className }: { siteId: string; siteName: string; className?: string }) {
  const pathname = usePathname();
  return <Breadcrumb items={siteCrumbs({ id: siteId, name: siteName }, pathname)} className={className} />;
}

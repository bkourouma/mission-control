"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { WritingTabs } from "@/components/seo/shell/writing-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** Sous-routes qui sont des onglets ; tout autre segment est l'identifiant d'un document ouvert. */
const TAB_SEGMENTS: readonly (string | null)[] = [null, "optimiser", "fiche-site"];

/**
 * Titre de la rubrique et sous-onglets. Masqués quand un document est ouvert : l'éditeur a alors toute la hauteur
 * et porte son propre retour « Tous les documents ».
 */
export function WritingHeader({ siteId }: { siteId: string }) {
  const segment = useSelectedLayoutSegment();
  if (!TAB_SEGMENTS.includes(segment)) return null;
  return (
    <>
      <SectionHeader title="Rédaction" description="Rédigez des textes optimisés pour Google avec l'aide de l'IA, en respectant l'identité et le ton de votre site." />
      <WritingTabs siteId={siteId} />
    </>
  );
}

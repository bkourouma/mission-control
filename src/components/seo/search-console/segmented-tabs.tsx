"use client";

/**
 * Adaptateur de compatibilité : les onglets accessibles vivent désormais dans le kit (`@/components/seo/ui/tabs`).
 * Ce fichier ré-exporte les anciens noms pour les écrans qui l'importent encore.
 */
import { Tabs, panelId, tabId, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";

export { panelId, tabId, tabPanelProps, useTabIds, type TabItem };
export const SegmentedTabs = Tabs;

/**
 * Interfaces communes de l'analyse d'originalité des pages publiées (lot 4). Aucun import de Prisma ni du réseau :
 * la sélection, le préfiltre et la notation sont de la logique pure ou injectée.
 */
import type { OriginalityLevel } from "@/lib/seo/originality/types";
import type { PageDuplicate, PageOriginalityOverview, PageOriginalityScan } from "./types";

/** Texte comparable : une page publiée lue, ou un texte de l'éditeur. */
export interface TextEntry {
  /** Identifiant stable dans le scan : « p1, p2… » pour les pages, « d1, d2… » pour les textes de l'éditeur. */
  id: string;
  kind: "PAGE" | "DOCUMENT";
  /** Titre affiché en face d'un doublon. */
  label: string;
  url: string | null;
  documentId: string | null;
  /** Texte brut. */
  text: string;
}

/** Page retenue pour la lecture ; `twins` = pages au contenu strictement identique (même contentHash), gardées une seule fois. */
export interface SelectedPage {
  url: string;
  title: string | null;
  wordCount: number;
  contentHash: string | null;
  twins: { url: string; title: string | null; wordCount: number }[];
}

export interface PageSelection {
  origin: "audit" | "sitemap";
  /** Au plus PAGE_SCAN_MAX_PAGES pages au total, jumelles comprises. */
  pages: SelectedPage[];
}

export interface PageScore {
  score: number;
  level: OriginalityLevel;
  duplicates: PageDuplicate[];
}

/** Réponse de GET originalite-pages et originalite-pages/[scanId] : la vue du contrat + l'historique court (5 scans au plus). */
export interface PageOriginalityResponse extends PageOriginalityOverview {
  history: PageOriginalityScan[];
}

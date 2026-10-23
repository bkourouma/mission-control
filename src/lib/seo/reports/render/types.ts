/** Entrée du rendu HTML d'un rapport. Tout est déjà lu : le rendu est une fonction pure. */
import type { ResolvedBlock } from "../data/types";
import type { LogoMime, ReportPeriod } from "../types";

export interface ReportBranding {
  /** Nom de la structure (peut être vide). */
  name: string;
  /** Couleurs au format #rrggbb, déjà validées par le contrat. */
  primaryColor: string;
  accentColor: string;
  /** Logo déjà nettoyé (SVG sans script), en base64 ; null sans logo. */
  logo: { mime: LogoMime; data: string } | null;
}

export interface ReportRenderInput {
  reportName: string;
  siteName: string;
  siteDomain: string;
  period: ReportPeriod;
  /** Instant de production (affiché « Généré le … »). */
  generatedAt: Date;
  branding: ReportBranding;
  /** Résumé en 5 lignes (lignes séparées par des retours à la ligne), null s'il n'y en a pas. */
  summary: string | null;
  /** Mention affichée à la place du résumé quand il n'y en a pas (« Résumé automatique indisponible : … »). */
  summaryNote: string | null;
  blocks: ResolvedBlock[];
  /** Aperçu : bandeau « Aperçu » en tête, sans résumé. */
  preview?: boolean;
}

/**
 * Écrans « Sites » du module SEO : un seul point d'entrée.
 * Chaque composant client porte sa propre directive "use client" ; LinkedRepo s'utilise aussi dans un composant serveur.
 */
export { DangerZone, SiteArchiveSection, SiteDeleteSection } from "./danger-zone";
export { Field, Panel } from "./field";
export { LinkedRepo } from "./linked-repo";
export { PurgeNotice } from "./purge-notice";
export { SiteCompetitors } from "./site-competitors";
export { SiteFolderField } from "./site-folder-field";
export { SiteForm, type SiteFormProps } from "./site-form";
export { SiteSourcesSection } from "./site-sources-section";
export { Ga4Field, GscPropertyField, SourcesFields, UmamiWebsiteField, type SourcesFieldsProps } from "./sources-fields";
export { UmamiImportButton } from "./umami-import-button";

// Logique pure (testée)
export {
  buildCreateBody,
  buildPatchBody,
  COUNTRY_OPTIONS,
  LANGUAGE_OPTIONS,
  siteToFormValues,
  suggestGscProperty,
  summarizeImport,
} from "./site-form-logic";

/**
 * Contrat du lot « Sites » (F1) : types et constantes partagés entre la logique serveur (`sites.ts`), les routes
 * `/api/seo/sites/**` et les écrans `src/components/seo/sites/**`.
 * PUR : aucun import de Prisma ni de Node, utilisable côté navigateur.
 */
import type { SiteScope, SiteSummary } from "@/lib/seo/types";

/** Nombre maximal de concurrents par site. */
export const MAX_COMPETITORS = 10;

/** Portées proposées dans les formulaires (libellés français). */
export const SITE_SCOPE_OPTIONS: { value: SiteScope; label: string; hint: string }[] = [
  { value: "DOMAIN", label: "Domaine entier", hint: "exemple.com et tous ses sous-domaines" },
  { value: "SUBDOMAIN", label: "Sous-domaine", hint: "un seul sous-domaine, par ex. blog.exemple.com" },
  { value: "SUBFOLDER", label: "Sous-dossier", hint: "un chemin du site, par ex. exemple.com/blog" },
  { value: "URL", label: "URL exacte", hint: "une seule page, par ex. https://exemple.com/offre" },
];

/** Un site tel que le serveur le renvoie (JSON). */
export interface SiteDto extends SiteSummary {
  /** Date d'archivage (ISO) ou null. */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompetitorDto {
  id: string;
  /** « concurrent.com », sans protocole ni « www. ». */
  domain: string;
  name: string | null;
}

export interface FolderDto {
  id: string;
  name: string;
  /** Rang d'affichage (0, 1, 2…), sans trou. */
  position: number;
  /** Nombre de sites (archivés compris) dans ce dossier. */
  siteCount: number;
}

/** Dépôt GitHub qui contient le code du site (lecture seule : `ProjectRepo.siteId` = UUID Umami du site). */
export interface LinkedRepoDto {
  id: string;
  fullName: string;
  url: string;
  projectId: string;
  projectName: string;
}

/** Purge des anciennes données en cours (changement de propriété Search Console / GA4), source par source. */
export interface SitePurgeState {
  gsc: boolean;
  ga4: boolean;
}

/** Fiche complète d'un site. */
export interface SiteDetailDto extends SiteDto {
  competitors: CompetitorDto[];
  folder: { id: string; name: string } | null;
  /** Null si le site n'est pas lié à Umami ou si aucun dépôt n'est relié à son UUID Umami. */
  repo: LinkedRepoDto | null;
  /** Avertissements en français après une modification (ex. données purgées au changement de propriété) ; absent s'il n'y en a pas. */
  warnings?: string[];
  /** Purge des anciennes données en cours ; absent quand rien n'est en cours de suppression. */
  purging?: SitePurgeState;
}

/** Tous les sites et tous les dossiers (liste pour les écrans « Projets » et « Dossiers »). */
export interface SitesListDto {
  folders: FolderDto[];
  /** Triés par nom (collation française). Les archivés ne sont inclus que si demandé. */
  sites: SiteDto[];
}

/**
 * Valeurs du formulaire de site, toutes en TEXTE (chaîne vide = « non renseigné »).
 * C'est aussi la forme du corps JSON de création (POST) et de modification (PATCH, champs facultatifs) :
 * le serveur normalise (domaine, portée…) et valide ; `null` est accepté à la place de « » pour les champs facultatifs.
 */
export interface SiteFormValues {
  name: string;
  /** Domaine ou adresse saisis librement ; le serveur garde l'hôte, en minuscules, sans protocole, « www. », port ni chemin. */
  domain: string;
  scope: SiteScope;
  /** DOMAIN / SUBDOMAIN : laissé vide (déduit). SUBFOLDER : le chemin (« /blog » ou « exemple.com/blog »). URL : l'adresse complète. */
  scopeValue: string;
  /** Code pays ISO à 2 lettres, minuscules (défaut « ci »). */
  country: string;
  /** Code langue à 2 lettres, minuscules (défaut « fr »). */
  language: string;
  city: string;
  /** Propriété Search Console (« sc-domain:exemple.com » ou « https://exemple.com/ »). */
  gscProperty: string;
  /** Identifiant numérique de propriété GA4 (« properties/123456 » accepté et réduit à « 123456 »). */
  ga4PropertyId: string;
  /** UUID d'un site Umami. */
  umamiWebsiteId: string;
  folderId: string;
}

export const DEFAULT_COUNTRY = "ci";
export const DEFAULT_LANGUAGE = "fr";

export const EMPTY_SITE_FORM: SiteFormValues = {
  name: "",
  domain: "",
  scope: "DOMAIN",
  scopeValue: "",
  country: DEFAULT_COUNTRY,
  language: DEFAULT_LANGUAGE,
  city: "",
  gscProperty: "",
  ga4PropertyId: "",
  umamiWebsiteId: "",
  folderId: "",
};

/** Corps de POST /api/seo/sites/:id/concurrents. */
export interface CompetitorFormValues {
  domain: string;
  name: string;
}

/** Résultat de l'import des sites Umami (POST /api/seo/sites/import-umami). */
export interface UmamiImportResult {
  /** Umami est-il configuré (UMAMI_URL / USERNAME / PASSWORD) ? Si non, rien n'est tenté. */
  configured: boolean;
  /** Sites créés par cet import. */
  created: SiteDto[];
  /** Sites Umami déjà connus (déjà liés à un site) : ni modifiés ni dupliqués. */
  existing: number;
  /** Sites existants créés à la main, sans lien Umami, rattachés à l'UUID Umami car même domaine. */
  linked: SiteDto[];
  /** Sites Umami ignorés (domaine absent ou inutilisable) : leurs noms. */
  skipped: string[];
  /** Où aller ensuite : le 1er site créé, sinon le 1er rattaché, sinon le 1er déjà connu ; null si Umami est vide. */
  redirectSiteId: string | null;
}

/** Une propriété Search Console visible du compte de service. */
export interface GscPropertyOption {
  siteUrl: string;
  permissionLevel: string | null;
}

/** GET /api/seo/sites/gsc-properties : jamais d'erreur HTTP pour un Google injoignable (saisie libre alors). */
export interface GscPropertiesResult {
  /** GSC_CREDENTIALS renseigné et lisible ? */
  configured: boolean;
  properties: GscPropertyOption[];
  /** Message en français si la liste n'a pas pu être lue (la saisie libre reste possible), sinon null. */
  error: string | null;
}

export interface UmamiWebsiteOption {
  id: string;
  name: string;
  domain: string;
  /** Site SEO déjà lié à ce site Umami, s'il y en a un. */
  linkedSiteId: string | null;
}

/** GET /api/seo/sites/umami-websites : jamais d'erreur HTTP pour un Umami injoignable (saisie libre alors). */
export interface UmamiWebsitesResult {
  configured: boolean;
  websites: UmamiWebsiteOption[];
  error: string | null;
}

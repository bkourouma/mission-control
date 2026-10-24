/**
 * Contrat des données structurées de l'audit (JSON-LD, microdata, RDFa) : formes stockées, constats du validateur, passerelle
 * entre les types de constat et les contrôles du catalogue. Fichier sans dépendance serveur (partagé avec les écrans).
 *
 * Stockage : `AuditPage.schemaItems` = JSON d'un `SchemaDoc` borné (jamais le HTML). `null` = page sans extraction (audit antérieur
 * à la phase 2, page non HTML ou en erreur) ; un document vide `{ v: 1, items: [], truncated: false }` = page lue, sans donnée structurée.
 */

export const SCHEMA_SYNTAXES = ["jsonld", "microdata", "rdfa"] as const;
export type SchemaSyntax = (typeof SCHEMA_SYNTAXES)[number];

/** Libellés français des syntaxes. */
export const SCHEMA_SYNTAX_LABELS: Record<SchemaSyntax, string> = {
  jsonld: "JSON-LD",
  microdata: "Microdonnées",
  rdfa: "RDFa",
};

export type SchemaScalar = string | number | boolean;
export type SchemaValue = SchemaScalar | SchemaNode;

/**
 * Un nœud (entité) : types courts sans préfixe (« Product », jamais « https://schema.org/Product »), identifiant éventuel
 * (`@id`, `itemid`, `resource`), propriétés SANS préfixe (« schema:name » devient « name »), valeurs TOUJOURS en liste.
 * Un nœud sans type et sans propriété, avec seulement un `id`, est une RÉFÉRENCE (`{"@id": "..."}`) à un autre nœud du document.
 */
export type SchemaNode = {
  types: string[];
  id?: string;
  props: Record<string, SchemaValue[]>;
};

/** Un élément de premier niveau d'une page (un bloc JSON-LD éclaté en `@graph` donne un élément par nœud). */
export type SchemaItem = {
  syntax: SchemaSyntax;
  node: SchemaNode;
  /**
   * JSON-LD seulement : `@context` du bloc d'origine en texte (chaînes jointes par une espace ; `@vocab` d'un contexte objet inclus),
   * `null` si absent. Une chaîne vide = contexte présent mais sans texte reconnaissable. Microdata et RDFa : `undefined`.
   */
  context?: string | null;
  /** Rang du bloc JSON-LD d'origine dans la page (0, 1, …) ; sert à regrouper les nœuds d'un même `@graph`. */
  block?: number;
};

export type SchemaDoc = {
  v: 1;
  items: SchemaItem[];
  /** Vrai si des éléments ou des valeurs ont été écartés pour respecter les bornes. */
  truncated: boolean;
};

/** Bornes de stockage (appliquées par `structured-doc.ts`). */
export const SCHEMA_LIMITS = {
  maxItems: 80, // éléments de premier niveau par page
  maxDepth: 8, // profondeur d'imbrication des nœuds
  maxProps: 60, // propriétés par nœud
  maxValues: 30, // valeurs par propriété
  maxString: 400, // caractères d'une chaîne
  maxJsonChars: 30_000, // taille du JSON stocké par page
  maxNodes: 600, // nœuds au total par page
} as const;

// ───────────── Constats du validateur ─────────────

/**
 * Types de constat. Chacun correspond à UN contrôle du catalogue (`STRUCTURED_KIND_CHECK`) :
 *  - required-missing : propriété requise absente ou vide ;
 *  - recommended-missing : propriété recommandée absente ou vide ;
 *  - invalid-value : valeur au mauvais format (adresse, date ISO 8601, durée, prix, devise ISO 4217, note hors intervalle…) ;
 *  - context-invalid : `@context` absent ou autre que schema.org (JSON-LD) ;
 *  - duplicate : même entité déclarée plusieurs fois (ou dans deux syntaxes) ;
 *  - inconsistent : incohérence entre valeurs (dates inversées, compteur nul avec note, positions non consécutives…) ;
 *  - json-invalid : bloc JSON-LD illisible (déjà couvert par le contrôle existant `schema-jsonld-invalid`).
 */
export const STRUCTURED_KINDS = ["required-missing", "recommended-missing", "invalid-value", "context-invalid", "duplicate", "inconsistent", "json-invalid"] as const;
export type StructuredKind = (typeof STRUCTURED_KINDS)[number];

/** Contrôle du catalogue (`checks-catalog.ts`) qui porte chaque type de constat. */
export const STRUCTURED_KIND_CHECK: Record<StructuredKind, string> = {
  "required-missing": "schema-required-missing",
  "recommended-missing": "schema-recommended-missing",
  "invalid-value": "schema-invalid-value",
  "context-invalid": "schema-context-invalid",
  duplicate: "schema-duplicate",
  inconsistent: "schema-inconsistent",
  "json-invalid": "schema-jsonld-invalid",
};

/** Gravité d'une ligne `AuditStructuredIssue` (deux valeurs, en minuscules). */
export type StructuredSeverity = "error" | "warning";

/** Libellés français des types de constat. */
export const STRUCTURED_KIND_LABELS: Record<StructuredKind, string> = {
  "required-missing": "Propriété requise absente",
  "recommended-missing": "Propriété recommandée absente",
  "invalid-value": "Valeur invalide",
  "context-invalid": "@context absent ou erroné",
  duplicate: "Doublon",
  inconsistent: "Incohérence",
  "json-invalid": "JSON-LD illisible",
};

/** Un constat du validateur sur une page. */
export type StructuredFinding = {
  kind: StructuredKind;
  /** Identifiant stable de la règle : `<kind>:<Type>` ou `<kind>:<Type>.<propriété>` (ex. « required-missing:Product.name »). */
  code: string;
  /** Type schema.org concerné (« Product », « Offer »…) ; « general » quand aucun type précis (JSON illisible, contexte). */
  type: string;
  property: string | null;
  syntax: SchemaSyntax | null;
  /** Phrase française décrivant le problème. */
  message: string;
  /** Valeur fautive, bornée à 200 caractères ; null si sans objet. */
  value: string | null;
};

export const FINDING_VALUE_MAX = 200;

export function findingCode(kind: StructuredKind, type: string, property: string | null): string {
  return `${kind}:${type}${property ? `.${property}` : ""}`;
}

/** Entrée du validateur : le document de la page (null = pas d'extraction) et le nombre de blocs JSON-LD illisibles. */
export type StructuredPageInput = {
  doc: SchemaDoc | null;
  jsonInvalidCount: number;
};

/** Ligne prête à être écrite dans `AuditStructuredIssue` (sans id, ni auditId, ni createdAt). */
export type StructuredIssueRow = {
  pageId: number;
  type: string;
  property: string | null;
  severity: StructuredSeverity;
  code: string;
  syntax: SchemaSyntax | null;
  message: string;
  value: string | null;
};

/** Plafonds d'écriture des lignes `AuditStructuredIssue`. */
export const STRUCTURED_ROW_LIMITS = { perPage: 40, perAudit: 30_000 } as const;

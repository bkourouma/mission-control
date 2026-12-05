import { z } from "zod";
import type { AuditPageData } from "./types";

/**
 * Contrat des filtres de l'explorateur de pages : un arbre ET / OU de conditions
 * { champ, opérateur, valeur }. Stocké en JSON texte (SiteCustomCheck.filter) : toujours relu par parsePageFilter.
 */

export const MAX_FILTER_DEPTH = 3; // groupes imbriqués : le groupe racine compte pour 1
export const MAX_FILTER_CONDITIONS = 20;

export const FIELD_TYPES = ["text", "number", "boolean", "list"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FILTER_OPERATORS = [
  "eq", // égal à
  "neq", // différent de
  "contains", // contient (texte) ou liste contenant la valeur
  "notContains",
  "startsWith",
  "endsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "isEmpty", // absent ou vide (sans valeur)
  "isNotEmpty",
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  eq: "est égal à",
  neq: "est différent de",
  contains: "contient",
  notContains: "ne contient pas",
  startsWith: "commence par",
  endsWith: "se termine par",
  gt: "est supérieur à",
  gte: "est supérieur ou égal à",
  lt: "est inférieur à",
  lte: "est inférieur ou égal à",
  isEmpty: "est vide",
  isNotEmpty: "n'est pas vide",
};

/** Opérateurs permis par type de champ. */
export const OPERATORS_BY_TYPE: Record<FieldType, readonly FilterOperator[]> = {
  text: ["eq", "neq", "contains", "notContains", "startsWith", "endsWith", "isEmpty", "isNotEmpty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"],
  boolean: ["eq"],
  list: ["contains", "notContains", "isEmpty", "isNotEmpty"],
};

/** Opérateurs qui ne portent aucune valeur. */
export const VALUELESS_OPERATORS: readonly FilterOperator[] = ["isEmpty", "isNotEmpty"];

export type AuditPageField = {
  key: keyof AuditPageData;
  label: string; // libellé français
  type: FieldType;
  operators: readonly FilterOperator[];
};

function f(key: keyof AuditPageData, label: string, type: FieldType): AuditPageField {
  return { key, label, type, operators: OPERATORS_BY_TYPE[type] };
}

/** Champs filtrables et affichables (colonnes de l'explorateur). Clé = propriété d'AuditPageData. */
export const AUDIT_PAGE_FIELDS: readonly AuditPageField[] = [
  f("url", "URL", "text"),
  f("finalUrl", "URL finale", "text"),
  f("statusCode", "Code HTTP", "number"),
  f("redirectChain", "Chaîne de redirections", "list"),
  f("depth", "Profondeur", "number"),
  f("responseMs", "Temps de réponse (ms)", "number"),
  f("htmlBytes", "Poids du HTML (octets)", "number"),
  f("cssBytes", "Poids des CSS (octets)", "number"),
  f("jsBytes", "Poids du JavaScript (octets)", "number"),
  f("imageBytes", "Poids des images (octets)", "number"),
  f("contentType", "Type de contenu", "text"),
  f("title", "Titre", "text"),
  f("titleLength", "Longueur du titre", "number"),
  f("metaDescription", "Méta description", "text"),
  f("metaDescriptionLength", "Longueur de la méta description", "number"),
  f("h1", "Premier H1", "text"),
  f("h1Count", "Nombre de H1", "number"),
  f("canonical", "URL canonique", "text"),
  f("robotsMeta", "Balise meta robots", "text"),
  f("xRobotsTag", "En-tête X-Robots-Tag", "text"),
  f("indexable", "Indexable", "boolean"),
  f("blockedByRobots", "Bloquée par robots.txt", "boolean"),
  f("hreflang", "Hreflang", "list"),
  f("lang", "Langue", "text"),
  f("internalLinksOut", "Liens internes sortants", "number"),
  f("externalLinksOut", "Liens externes sortants", "number"),
  f("brokenLinksOut", "Liens cassés sortants", "number"),
  f("inlinks", "Liens entrants", "number"),
  f("imagesCount", "Nombre d'images", "number"),
  f("imagesWithoutAlt", "Images sans texte alternatif", "number"),
  f("imagesLegacyFormat", "Images au format ancien", "number"),
  f("imagesWithoutSize", "Images sans largeur ou sans hauteur", "number"),
  f("schemaTypes", "Types de données structurées", "list"),
  f("mixedContentCount", "Éléments en contenu mixte", "number"),
  f("schemaInvalidCount", "Blocs JSON-LD illisibles", "number"),
  f("inSitemap", "Dans le sitemap", "boolean"),
  f("linkRank", "LinkRank interne", "number"),
  f("wordCount", "Nombre de mots", "number"),
  f("contentHash", "Empreinte du contenu", "text"),
  f("rendered", "Rendue avec JavaScript", "boolean"),
  f("fetchError", "Erreur de récupération", "text"),
];

export const AUDIT_PAGE_FIELD_KEYS: (keyof AuditPageData)[] = AUDIT_PAGE_FIELDS.map((x) => x.key);

const FIELD_BY_KEY = new Map<string, AuditPageField>(AUDIT_PAGE_FIELDS.map((x) => [x.key, x]));

export function getPageField(key: string): AuditPageField | undefined {
  return FIELD_BY_KEY.get(key);
}

export type FilterValue = string | number | boolean;

export type FilterCondition = {
  field: keyof AuditPageData;
  op: FilterOperator;
  value?: FilterValue;
};

export type FilterGroup = {
  combinator: "and" | "or";
  children: FilterNode[];
};

export type FilterNode = FilterCondition | FilterGroup;

export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return "children" in node;
}

const conditionSchema = z
  .object({
    field: z.string(),
    op: z.enum(FILTER_OPERATORS),
    value: z.union([z.string().max(500), z.number().finite(), z.boolean()]).optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const field = FIELD_BY_KEY.get(c.field);
    if (!field) {
      ctx.addIssue({ code: "custom", message: `Champ inconnu : « ${c.field.slice(0, 40)} ».`, path: ["field"] });
      return;
    }
    if (!field.operators.includes(c.op)) {
      ctx.addIssue({ code: "custom", message: `L'opérateur « ${OPERATOR_LABELS[c.op]} » n'est pas permis pour « ${field.label} ».`, path: ["op"] });
      return;
    }
    if (VALUELESS_OPERATORS.includes(c.op)) {
      if (c.value !== undefined) ctx.addIssue({ code: "custom", message: "Cet opérateur n'attend aucune valeur.", path: ["value"] });
      return;
    }
    if (c.value === undefined) {
      ctx.addIssue({ code: "custom", message: `Une valeur est attendue pour « ${field.label} ».`, path: ["value"] });
      return;
    }
    const attendu = field.type === "number" ? "number" : field.type === "boolean" ? "boolean" : "string";
    if (typeof c.value !== attendu) {
      const nom = attendu === "number" ? "un nombre" : attendu === "boolean" ? "oui ou non" : "un texte";
      ctx.addIssue({ code: "custom", message: `« ${field.label} » attend ${nom}.`, path: ["value"] });
    }
  });

const groupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z
    .object({
      combinator: z.enum(["and", "or"]),
      children: z.array(z.union([conditionSchema, groupSchema])).min(1, "Un groupe de filtres ne peut pas être vide."),
    })
    .strict(),
) as unknown as z.ZodType<FilterGroup>;

/** Schéma zod d'un filtre : un groupe racine. Les bornes de profondeur et de nombre sont vérifiées par parsePageFilter. */
export const pageFilterSchema: z.ZodType<FilterGroup> = groupSchema;

function countConditions(node: FilterNode): number {
  return isFilterGroup(node) ? node.children.reduce((n, c) => n + countConditions(c), 0) : 1;
}

/** Vrai si un groupe de la valeur brute dépasse la profondeur permise (le groupe racine est au niveau 1). */
function tropProfond(v: unknown, niveau: number): boolean {
  if (!v || typeof v !== "object" || !Array.isArray((v as { children?: unknown }).children)) return false;
  if (niveau > MAX_FILTER_DEPTH) return true;
  return ((v as { children: unknown[] }).children).some((c) => tropProfond(c, niveau + 1));
}

export type ParsePageFilterResult = { ok: true; filter: FilterGroup } | { ok: false; error: string };

/**
 * Lit un filtre (texte JSON ou valeur déjà décodée) sans jamais lever d'exception : refuse les champs inconnus,
 * les opérateurs non permis, les valeurs mal typées, plus de 3 niveaux de groupes et plus de 20 conditions.
 */
export function parsePageFilter(input: unknown): ParsePageFilterResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    if (input.length > 20_000) return { ok: false, error: "Le filtre est trop volumineux." };
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: "Le filtre n'est pas un JSON valide." };
    }
  }
  // Profondeur bornée avant la validation récursive, pour ne pas descendre dans une structure démesurée.
  if (tropProfond(raw, 1)) {
    return { ok: false, error: `Le filtre est trop imbriqué (${MAX_FILTER_DEPTH} niveaux de groupes au plus).` };
  }
  const r = pageFilterSchema.safeParse(raw);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "Filtre invalide." };
  if (countConditions(r.data) > MAX_FILTER_CONDITIONS) {
    return { ok: false, error: `Le filtre compte trop de conditions (${MAX_FILTER_CONDITIONS} au plus).` };
  }
  return { ok: true, filter: r.data };
}

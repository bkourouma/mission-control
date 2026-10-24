/**
 * Logique pure de l'onglet « Données structurées » de l'audit : lecture des paramètres de requête, synthèse par type,
 * lecture humaine du document d'une page, lignes d'export CSV. Aucun accès à la base ni au réseau.
 */
import {
  SCHEMA_SYNTAXES,
  SCHEMA_SYNTAX_LABELS,
  type SchemaDoc,
  type SchemaNode,
  type SchemaSyntax,
  type SchemaValue,
  type StructuredSeverity,
} from "@/lib/seo/audit/structured-types";

export const STRUCTURED_OLD_AUDIT_MESSAGE = "Cet audit ne contient pas le détail des données structurées : relancez l'audit pour l'obtenir.";

/** Type « général » : constats sans type schema.org précis (JSON illisible, contexte). Exclu du tableau par type. */
export const STRUCTURED_GENERAL_TYPE = "general";

const SEVERITIES: readonly StructuredSeverity[] = ["error", "warning"];

// ───────────── Types ─────────────

export type StructuredIssueView = {
  id: number;
  pageId: number;
  pageUrl: string;
  type: string;
  property: string | null;
  severity: StructuredSeverity;
  code: string;
  syntax: SchemaSyntax | null;
  message: string;
  value: string | null;
};

export type StructuredTypeSummary = { type: string; pages: number; errors: number; warnings: number };

export type StructuredQuery = {
  type: string | null;
  severity: StructuredSeverity | null;
  syntax: SchemaSyntax | null;
  /** Sous-chaîne d'adresse, en minuscules, 200 caractères au plus. */
  page: string | null;
  pageNumber: number;
  pageSize: number;
};

/** Forme renvoyée par l'API de synthèse. `hasDetail` faux = audit ancien, sans `schemaItems`. */
export type StructuredOverview = {
  auditId: string | null;
  hasDetail: boolean;
  pagesWithData: number;
  pagesWithoutData: number;
  errors: number;
  warnings: number;
  types: StructuredTypeSummary[];
};

// ───────────── Libellés ─────────────

export function severityLabel(s: StructuredSeverity): string {
  return s === "error" ? "Erreur" : "Avertissement";
}

/** Le kit `src/components/seo/ui/` n'expose aucun jeton de gravité : on renvoie des chaînes simples. */
export function severityTone(s: StructuredSeverity): "critical" | "warning" {
  return s === "error" ? "critical" : "warning";
}

export function syntaxLabel(s: SchemaSyntax | null | undefined): string {
  return s ? SCHEMA_SYNTAX_LABELS[s] ?? "" : "";
}

// ───────────── Paramètres de requête ─────────────

export const STRUCTURED_TYPE_MAX = 80;
export const STRUCTURED_PAGE_MAX = 200;
export const STRUCTURED_DEFAULT_PAGE_SIZE = 50;
export const STRUCTURED_MAX_PAGE_SIZE = 200;

function clean(params: URLSearchParams, name: string): string | undefined {
  const v = params.get(name)?.trim();
  return v ? v : undefined;
}

function intIn(raw: string | undefined, name: string, min: number, max: number, fallback: number): number | string {
  if (raw === undefined) return fallback;
  const n = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n)) return `Le paramètre « ${name} » doit être un nombre entier.`;
  if (n < min) return `Le paramètre « ${name} » doit valoir ${min} au moins.`;
  if (n > max) return `Le paramètre « ${name} » doit valoir ${max} au plus.`;
  return n;
}

export function parseStructuredQuery(params: URLSearchParams): { ok: true; query: StructuredQuery } | { ok: false; error: string } {
  const type = clean(params, "type");
  if (type !== undefined && type.length > STRUCTURED_TYPE_MAX) return { ok: false, error: `Le type est trop long (${STRUCTURED_TYPE_MAX} caractères au plus).` };

  const gravite = clean(params, "gravite");
  if (gravite !== undefined && !SEVERITIES.includes(gravite as StructuredSeverity)) return { ok: false, error: "Gravité inconnue." };

  const syntaxe = clean(params, "syntaxe");
  if (syntaxe !== undefined && !SCHEMA_SYNTAXES.includes(syntaxe as SchemaSyntax)) return { ok: false, error: "Syntaxe inconnue." };

  const numero = intIn(clean(params, "numero"), "numero", 1, Number.MAX_SAFE_INTEGER, 1);
  if (typeof numero === "string") return { ok: false, error: numero };
  const taille = intIn(clean(params, "taille"), "taille", 1, STRUCTURED_MAX_PAGE_SIZE, STRUCTURED_DEFAULT_PAGE_SIZE);
  if (typeof taille === "string") return { ok: false, error: taille };

  const page = clean(params, "page");
  return {
    ok: true,
    query: {
      type: type ?? null,
      severity: (gravite as StructuredSeverity | undefined) ?? null,
      syntax: (syntaxe as SchemaSyntax | undefined) ?? null,
      // Un texte plus long est tronqué (recherche approximative, sans danger) plutôt que refusé.
      page: page ? page.toLowerCase().slice(0, STRUCTURED_PAGE_MAX) : null,
      pageNumber: numero,
      pageSize: taille,
    },
  };
}

// ───────────── Synthèse par type ─────────────

export function totalsOf(issues: readonly { severity: StructuredSeverity }[]): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const i of issues) {
    if (i.severity === "error") errors++;
    else if (i.severity === "warning") warnings++;
  }
  return { errors, warnings };
}

export function buildTypeSummary(
  pages: readonly { pageId: number; types: readonly string[] }[],
  issues: readonly { pageId: number; type: string; severity: StructuredSeverity }[],
): StructuredTypeSummary[] {
  const map = new Map<string, { pages: Set<number>; errors: number; warnings: number }>();
  const entry = (type: string) => {
    let e = map.get(type);
    if (!e) map.set(type, (e = { pages: new Set(), errors: 0, warnings: 0 }));
    return e;
  };
  for (const p of pages) {
    for (const t of p.types) if (t && t !== STRUCTURED_GENERAL_TYPE) entry(t).pages.add(p.pageId);
  }
  for (const i of issues) {
    if (!i.type || i.type === STRUCTURED_GENERAL_TYPE) continue;
    const e = entry(i.type);
    e.pages.add(i.pageId);
    if (i.severity === "error") e.errors++;
    else if (i.severity === "warning") e.warnings++;
  }
  return [...map.entries()]
    .map(([type, e]) => ({ type, pages: e.pages.size, errors: e.errors, warnings: e.warnings }))
    .sort((a, b) => b.errors - a.errors || b.warnings - a.warnings || b.pages - a.pages || a.type.localeCompare(b.type, "fr"));
}

// ───────────── Lecture humaine d'un document ─────────────

export type DescribedItem = {
  syntax: SchemaSyntax;
  syntaxLabel: string;
  types: string[];
  id: string | null;
  context: string | null | undefined;
  properties: { name: string; values: string[] }[];
};

export const DESCRIBE_LIMITS = { maxString: 160, maxValues: 12, maxProps: 40, summaryProps: 4, summaryDepth: 3 } as const;

function cut(text: string, max: number = DESCRIBE_LIMITS.maxString): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}

function isNode(v: unknown): v is SchemaNode {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function scalarText(v: unknown): string {
  if (typeof v === "string") return cut(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

/** Résumé d'un nœud en une ligne : « Type (propriété=valeur, …) ». Sûr sur cycles et profondeurs. */
function summarize(node: SchemaNode, depth: number, seen: Set<object>): string {
  const types = Array.isArray(node.types) ? node.types.filter((t) => typeof t === "string" && t) : [];
  const label = types.length ? types.join(" / ") : node.id ? "Référence" : "Élément";
  if (seen.has(node)) return cut(`${label} (…)`);
  const props = node.props && typeof node.props === "object" ? Object.entries(node.props) : [];
  const parts: string[] = [];
  if (props.length === 0) {
    if (node.id) parts.push(`id=${cut(String(node.id), 80)}`);
  } else if (depth < DESCRIBE_LIMITS.summaryDepth) {
    seen.add(node);
    for (const [name, values] of props.slice(0, DESCRIBE_LIMITS.summaryProps)) {
      const first = Array.isArray(values) ? values[0] : undefined;
      if (first === undefined) continue;
      const text = isNode(first) ? summarize(first, depth + 1, seen) : scalarText(first);
      if (text) parts.push(`${name}=${text}`);
    }
    seen.delete(node);
    if (props.length > DESCRIBE_LIMITS.summaryProps) parts.push("…");
  }
  return cut(parts.length ? `${label} (${parts.join(", ")})` : label);
}

function describeValue(v: SchemaValue): string {
  return isNode(v) ? summarize(v, 0, new Set()) : scalarText(v);
}

export function describeSchemaDoc(doc: SchemaDoc | null): DescribedItem[] {
  if (!doc || !Array.isArray(doc.items)) return [];
  const out: DescribedItem[] = [];
  for (const item of doc.items) {
    const node = item?.node;
    if (!node) continue;
    const properties: { name: string; values: string[] }[] = [];
    const entries = node.props && typeof node.props === "object" ? Object.entries(node.props) : [];
    for (const [name, values] of entries.slice(0, DESCRIBE_LIMITS.maxProps)) {
      const list = Array.isArray(values) ? values : [];
      const texts = list.slice(0, DESCRIBE_LIMITS.maxValues).map(describeValue).filter((t) => t !== "");
      properties.push({ name, values: texts });
    }
    out.push({
      syntax: item.syntax,
      syntaxLabel: syntaxLabel(item.syntax),
      types: Array.isArray(node.types) ? [...node.types] : [],
      id: node.id ?? null,
      context: item.context,
      properties,
    });
  }
  return out;
}

// ───────────── Export CSV ─────────────

export const STRUCTURED_CSV_HEADERS = ["Page", "Type", "Propriété", "Gravité", "Syntaxe", "Problème", "Valeur"] as const;

/**
 * Lignes seulement : l'échappement (BOM, « ; », CRLF, protection contre l'injection de formule) est fait par `buildCsv`
 * (`src/app/api/seo/[siteId]/audit/export/csv.ts`, qui s'appuie sur `csvCell` de `src/components/seo/ui/data-table-logic.ts`).
 */
export function structuredCsvRows(issues: readonly StructuredIssueView[]): string[][] {
  return issues.map((i) => [i.pageUrl, i.type, i.property ?? "", severityLabel(i.severity), syntaxLabel(i.syntax), i.message, i.value ?? ""]);
}

/**
 * Bornage, sérialisation et relecture des documents de données structurées (`SchemaDoc`). Fonctions pures, sans dépendance
 * serveur ; aucune ne lève d'exception, quelle que soit l'entrée (JSON stocké corrompu, objets inattendus…).
 */
import { SCHEMA_LIMITS, SCHEMA_SYNTAXES } from "./structured-types";
import type { SchemaDoc, SchemaItem, SchemaNode, SchemaSyntax, SchemaValue } from "./structured-types";

const MAX_TYPES = 20;
/** Au-delà, un JSON relu est jugé illisible (le JSON stocké reste sous `maxJsonChars`). */
const MAX_PARSE_CHARS = 500_000;

/** Forme courte d'un type ou d'un nom de propriété : « https://schema.org/Product » et « schema:Product » donnent « Product ». */
export function shortSchemaType(raw: string): string {
  const t = typeof raw === "string" ? raw.trim() : "";
  const i = Math.max(t.lastIndexOf("/"), t.lastIndexOf("#"), t.lastIndexOf(":"));
  return i >= 0 ? t.slice(i + 1) : t;
}

type Ctx = { nodes: number; truncated: boolean };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cut(s: string, ctx: Ctx): string {
  if (s.length <= SCHEMA_LIMITS.maxString) return s;
  ctx.truncated = true;
  return s.slice(0, SCHEMA_LIMITS.maxString);
}

/** Reconstruit un nœud conforme aux bornes à partir d'une valeur quelconque ; null si la forme est inutilisable. */
function boundNode(raw: unknown, depth: number, ctx: Ctx): SchemaNode | null {
  if (!isObj(raw)) return null;
  if (depth > SCHEMA_LIMITS.maxDepth || ctx.nodes >= SCHEMA_LIMITS.maxNodes) {
    ctx.truncated = true;
    return null;
  }
  ctx.nodes++;
  const node: SchemaNode = { types: [], props: {} };
  if (Array.isArray(raw.types)) {
    for (const t of raw.types) {
      if (typeof t !== "string" || !t) continue;
      if (node.types.length >= MAX_TYPES) {
        ctx.truncated = true;
        break;
      }
      node.types.push(cut(t, ctx));
    }
  }
  if (typeof raw.id === "string" && raw.id) node.id = cut(raw.id, ctx);
  if (isObj(raw.props)) {
    let count = 0;
    for (const key of Object.keys(raw.props)) {
      if (key === "__proto__" || !key) continue;
      const list = raw.props[key];
      if (!Array.isArray(list)) continue;
      if (count >= SCHEMA_LIMITS.maxProps) {
        ctx.truncated = true;
        break;
      }
      const vals: SchemaValue[] = [];
      for (let i = 0; i < list.length; i++) {
        if (vals.length >= SCHEMA_LIMITS.maxValues) {
          ctx.truncated = true;
          break;
        }
        const v = list[i];
        if (typeof v === "string") vals.push(cut(v, ctx));
        else if (typeof v === "number") {
          if (Number.isFinite(v)) vals.push(v);
        } else if (typeof v === "boolean") vals.push(v);
        else if (isObj(v)) {
          const child = boundNode(v, depth + 1, ctx);
          if (child) vals.push(child);
        }
      }
      if (vals.length > 0) {
        node.props[cut(key, ctx)] = vals;
        count++;
      }
    }
  }
  return node;
}

/** Applique toutes les bornes de `SCHEMA_LIMITS` ; `truncated` est vrai si quoi que ce soit a été écarté. */
export function boundSchemaDoc(items: SchemaItem[], truncatedAlready = false): SchemaDoc {
  const ctx: Ctx = { nodes: 0, truncated: truncatedAlready === true };
  const out: SchemaItem[] = [];
  const list: unknown[] = Array.isArray(items) ? items : [];
  for (let i = 0; i < list.length; i++) {
    if (out.length >= SCHEMA_LIMITS.maxItems) {
      ctx.truncated = true;
      break;
    }
    const raw = list[i];
    if (!isObj(raw)) continue;
    if (!(SCHEMA_SYNTAXES as readonly unknown[]).includes(raw.syntax)) continue;
    const node = boundNode(raw.node, 1, ctx);
    if (!node) continue;
    const item: SchemaItem = { syntax: raw.syntax as SchemaSyntax, node };
    if (raw.context === null) item.context = null;
    else if (typeof raw.context === "string") item.context = cut(raw.context, ctx);
    if (typeof raw.block === "number" && Number.isInteger(raw.block) && raw.block >= 0) item.block = raw.block;
    out.push(item);
  }

  // Taille du JSON stocké : un élément qui ne tient plus est écarté (les suivants, plus petits, peuvent encore tenir).
  const overhead = JSON.stringify({ v: 1, items: [], truncated: true }).length;
  let total = overhead;
  const kept: SchemaItem[] = [];
  for (const item of out) {
    const size = JSON.stringify(item).length + (kept.length > 0 ? 1 : 0);
    if (total + size > SCHEMA_LIMITS.maxJsonChars) {
      ctx.truncated = true;
      continue;
    }
    total += size;
    kept.push(item);
  }
  out.length = 0;
  out.push(...kept);
  return { v: 1, items: out, truncated: ctx.truncated };
}

/** JSON compact d'un document (à stocker dans `AuditPage.schemaItems`). */
export function serializeSchemaDoc(doc: SchemaDoc): string {
  return JSON.stringify(doc);
}

/** Relit un document stocké. Renvoie null si vide, illisible ou de version inconnue ; ne lève jamais. */
export function parseSchemaDoc(raw: string | null | undefined): SchemaDoc | null {
  try {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_PARSE_CHARS) return null;
    const data: unknown = JSON.parse(raw);
    if (!isObj(data) || data.v !== 1 || !Array.isArray(data.items)) return null;
    return boundSchemaDoc(data.items as SchemaItem[], data.truncated === true);
  } catch {
    return null;
  }
}

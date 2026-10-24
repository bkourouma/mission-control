/**
 * Collecteur de données structurées branché sur le flux htmlparser2 de `extractHtml` : JSON-LD (blocs déjà analysés),
 * microdata (`itemscope`, `itemtype`, `itemprop`, `itemid`) et RDFa simple (schema.org seulement). Jamais d'arbre DOM : l'état
 * se limite à un compteur de profondeur et à des piles de trames pour les seuls éléments utiles ; les chaînes sont bornées
 * au fil de l'eau. Ne gère pas `itemref`. Les valeurs vides des microdata et du RDFa sont ignorées.
 */
import { boundSchemaDoc, shortSchemaType } from "./structured-doc";
import { SCHEMA_LIMITS } from "./structured-types";
import type { SchemaDoc, SchemaItem, SchemaNode, SchemaSyntax, SchemaValue } from "./structured-types";

/** Plafonds bruts de collecte (au-delà des bornes de stockage, qui sont appliquées par `boundSchemaDoc`). */
const RAW_MAX_ITEMS = 400;
const RAW_MAX_NODES = SCHEMA_LIMITS.maxNodes * 3;
const RAW_MAX_KEYS = 400;
const RAW_MAX_PROPS = 100;
const RAW_MAX_VALUES = 60;
const RAW_MAX_SCAN = 100;
const STRING_CAP = SCHEMA_LIMITS.maxString + 1; // un caractère de plus pour que le bornage détecte la coupe

export type StructuredCollector = {
  openTag(name: string, attribs: Record<string, string>): void;
  text(data: string): void;
  closeTag(name: string): void;
  /** Valeur déjà analysée d'un bloc `application/ld+json`. */
  addJsonLd(parsed: unknown): void;
  finish(): SchemaDoc;
};

type Scope = { depth: number; node: SchemaNode; syntax: SchemaSyntax };
type TextFrame = { depth: number; names: string[]; node: SchemaNode; buf: string };

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function tokens(v: string | undefined): string[] {
  return v ? v.split(/\s+/).filter(Boolean) : [];
}

function microValueAttr(name: string, a: Record<string, string>): string | undefined {
  switch (name) {
    case "meta":
      return a.content;
    case "a":
    case "area":
    case "link":
      return a.href;
    case "img":
    case "audio":
    case "video":
    case "source":
    case "embed":
    case "iframe":
    case "track":
      return a.src;
    case "object":
      return a.data;
    case "time":
      return a.datetime;
    case "data":
    case "meter":
      return a.value;
    default:
      return undefined;
  }
}

/** Jeton RDFa accepté : schema.org explicite (« schema: » ou URL), ou sans préfixe sous un `vocab` schema.org. */
function rdfaToken(t: string, vocabSchema: boolean): string | null {
  if (/schema\.org/i.test(t) || t.startsWith("schema:")) return shortSchemaType(t) || null;
  if (t.includes(":")) return null;
  return vocabSchema ? t : null;
}

/** `@context` d'un objet en texte : voir `SchemaItem.context`. */
function contextText(o: Record<string, unknown>): string | null {
  if (!hasOwn(o, "@context")) return null;
  const c = o["@context"];
  if (c === undefined) return null;
  const parts: string[] = [];
  const one = (v: unknown): void => {
    if (typeof v === "string") {
      if (v) parts.push(v.slice(0, STRING_CAP));
    } else if (isObj(v)) {
      // Contexte objet : `@vocab`, ou déclaration de préfixe (« schema »: « https://schema.org/ »).
      if (typeof v["@vocab"] === "string" && v["@vocab"]) parts.push(v["@vocab"].slice(0, STRING_CAP));
      let seen = 0;
      for (const key of Object.keys(v)) {
        if (seen++ >= 50) break;
        const x = v[key];
        if (key !== "@vocab" && typeof x === "string" && /^https?:\/\/(?:www\.)?schema\.org\/?$/i.test(x.trim())) parts.push(x.trim());
      }
    }
  };
  if (Array.isArray(c)) for (let i = 0; i < c.length && i < RAW_MAX_SCAN; i++) one(c[i]);
  else one(c);
  return parts.join(" ");
}

export function createStructuredCollector(opts?: { onType?: (shortType: string) => void }): StructuredCollector {
  const onType = opts?.onType;
  const items: SchemaItem[] = [];
  let truncated = false;
  let nodeCount = 0;
  let blockCount = 0;
  let depth = 0;
  const vocabStack: { depth: number; schema: boolean }[] = [];
  const scopes: Scope[] = [];
  const textFrames: TextFrame[] = [];

  const addValue = (node: SchemaNode, name: string, value: SchemaValue): void => {
    if (!name || name === "__proto__") return;
    let list: SchemaValue[];
    if (hasOwn(node.props, name)) list = node.props[name];
    else {
      if (Object.keys(node.props).length >= RAW_MAX_PROPS) {
        truncated = true;
        return;
      }
      list = [];
      node.props[name] = list;
    }
    if (list.length >= RAW_MAX_VALUES) truncated = true;
    else list.push(value);
  };

  const pushItem = (item: SchemaItem): void => {
    if (items.length >= RAW_MAX_ITEMS) truncated = true;
    else items.push(item);
  };

  // ───────────── HTML (microdata, RDFa) ─────────────

  const handle = (
    syntax: SchemaSyntax,
    d: number,
    types: string[] | null,
    id: string | undefined,
    names: string[],
    valueAttr: () => string | undefined,
  ): void => {
    const top = scopes.length > 0 ? scopes[scopes.length - 1] : undefined;
    const parent = top && top.syntax === syntax ? top : undefined;
    if (types !== null) {
      const node: SchemaNode = { types, props: {} };
      if (id) node.id = id.slice(0, STRING_CAP);
      if (nodeCount >= RAW_MAX_NODES) truncated = true;
      else {
        nodeCount++;
        if (names.length > 0 && parent) for (const n of names) addValue(parent.node, n, node);
        else pushItem({ syntax, node });
      }
      scopes.push({ depth: d, node, syntax });
    } else if (names.length > 0 && parent) {
      const v = valueAttr();
      if (v !== undefined) {
        const s = v.trim().slice(0, STRING_CAP);
        if (s) for (const n of names) addValue(parent.node, n, s);
      } else {
        textFrames.push({ depth: d, names, node: parent.node, buf: "" });
      }
    }
  };

  const closeFrame = (f: TextFrame): void => {
    const s = f.buf.trim();
    if (s) for (const n of f.names) addValue(f.node, n, s);
  };

  const openTag = (name: string, a: Record<string, string>): void => {
    const d = ++depth;
    if (a.vocab !== undefined) vocabStack.push({ depth: d, schema: /schema\.org/i.test(a.vocab) });
    if (a.itemscope !== undefined || a.itemprop !== undefined) {
      const isScope = a.itemscope !== undefined;
      let types: string[] | null = null;
      if (isScope) {
        types = [];
        for (const t of tokens(a.itemtype)) {
          const s = shortSchemaType(t);
          if (!s) continue;
          types.push(s);
          onType?.(s);
        }
      }
      handle("microdata", d, types, isScope ? a.itemid : undefined, tokens(a.itemprop), () => microValueAttr(name, a));
      return;
    }
    if (a.typeof === undefined && a.property === undefined) return;
    const vocabSchema = vocabStack.length > 0 && vocabStack[vocabStack.length - 1].schema;
    let types: string[] | null = null;
    if (a.typeof !== undefined) {
      const ts: string[] = [];
      for (const t of tokens(a.typeof)) {
        const s = rdfaToken(t, vocabSchema);
        if (s) {
          ts.push(s);
          onType?.(s);
        }
      }
      if (ts.length > 0) types = ts;
    }
    const names: string[] = [];
    for (const t of tokens(a.property)) {
      const s = rdfaToken(t, vocabSchema);
      if (s) names.push(s);
    }
    handle("rdfa", d, types, types ? (a.resource ?? a.about) : undefined, names, () => a.content ?? a.href ?? a.src ?? a.resource ?? a.datetime);
  };

  const text = (data: string): void => {
    if (textFrames.length === 0) return;
    const s = data.replace(/\s+/g, " ");
    for (const f of textFrames) {
      if (f.buf.length >= STRING_CAP) continue;
      const piece = f.buf === "" || f.buf.endsWith(" ") ? s.replace(/^ /, "") : s;
      f.buf = (f.buf + piece).slice(0, STRING_CAP);
    }
  };

  const closeTag = (): void => {
    if (depth <= 0) return;
    const d = depth--;
    if (vocabStack.length > 0 && vocabStack[vocabStack.length - 1].depth === d) vocabStack.pop();
    if (textFrames.length > 0 && textFrames[textFrames.length - 1].depth === d) closeFrame(textFrames.pop() as TextFrame);
    if (scopes.length > 0 && scopes[scopes.length - 1].depth === d) scopes.pop();
  };

  // ───────────── JSON-LD ─────────────

  const convertNode = (o: Record<string, unknown>, level: number): SchemaNode | null => {
    if (level > SCHEMA_LIMITS.maxDepth || nodeCount >= RAW_MAX_NODES) {
      truncated = true;
      return null;
    }
    nodeCount++;
    const node: SchemaNode = { types: [], props: {} };
    const t = o["@type"];
    const rawTypes = typeof t === "string" ? [t] : Array.isArray(t) ? t.slice(0, 40) : [];
    for (const x of rawTypes) {
      if (typeof x !== "string") continue;
      const s = shortSchemaType(x);
      if (s && !node.types.includes(s)) node.types.push(s);
    }
    if (typeof o["@id"] === "string" && o["@id"]) node.id = o["@id"].slice(0, STRING_CAP);
    let scanned = 0;
    for (const k in o) {
      if (!hasOwn(o, k)) continue;
      if (++scanned > RAW_MAX_KEYS) {
        truncated = true;
        break;
      }
      if (k.charCodeAt(0) === 64) continue; // « @ » : mots-clés JSON-LD
      const name = shortSchemaType(k);
      if (!name || name === "__proto__") continue;
      for (const v of convertValues(o[k], level + 1)) addValue(node, name, v);
    }
    return node;
  };

  const convertValues = (raw: unknown, level: number): SchemaValue[] => {
    const out: SchemaValue[] = [];
    const stack: unknown[] = [raw];
    let guard = 0;
    while (stack.length > 0 && out.length < RAW_MAX_VALUES && guard++ < 5000) {
      const v = stack.pop();
      if (typeof v === "string") out.push(v.slice(0, STRING_CAP));
      else if (typeof v === "number") {
        if (Number.isFinite(v)) out.push(v);
      } else if (typeof v === "boolean") out.push(v);
      else if (Array.isArray(v)) {
        for (let i = Math.min(v.length, RAW_MAX_VALUES * 2) - 1; i >= 0; i--) stack.push(v[i]);
      } else if (isObj(v)) {
        if (hasOwn(v, "@value")) {
          const x = v["@value"];
          if (typeof x === "string") out.push(x.slice(0, STRING_CAP));
          else if (typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x))) out.push(x);
        } else if (hasOwn(v, "@list")) stack.push(v["@list"]);
        else if (hasOwn(v, "@set")) stack.push(v["@set"]);
        else {
          const n = convertNode(v, level);
          if (n && (n.types.length > 0 || n.id !== undefined || Object.keys(n.props).length > 0)) out.push(n);
        }
      }
    }
    if (stack.length > 0) truncated = true;
    return out;
  };

  const addJsonLd = (parsed: unknown): void => {
    const block = blockCount++;
    const list: unknown[] = Array.isArray(parsed) ? parsed.slice(0, RAW_MAX_ITEMS) : [parsed];
    if (Array.isArray(parsed) && parsed.length > RAW_MAX_ITEMS) truncated = true;
    for (const root of list) {
      if (!isObj(root)) continue;
      const ctx = contextText(root);
      if (hasOwn(root, "@graph")) {
        const hasOwnData = hasOwn(root, "@type") || Object.keys(root).some((k) => k.charCodeAt(0) !== 64);
        if (hasOwnData) {
          const n = convertNode(root, 1);
          if (n) pushItem({ syntax: "jsonld", node: n, context: ctx, block });
        }
        const g = root["@graph"];
        const nodes: unknown[] = Array.isArray(g) ? g.slice(0, RAW_MAX_ITEMS) : [g];
        if (Array.isArray(g) && g.length > RAW_MAX_ITEMS) truncated = true;
        for (const gn of nodes) {
          if (!isObj(gn)) continue;
          const n = convertNode(gn, 1);
          if (!n) continue;
          const own = contextText(gn);
          pushItem({ syntax: "jsonld", node: n, context: own !== null ? own : ctx, block });
        }
      } else {
        const n = convertNode(root, 1);
        if (n) pushItem({ syntax: "jsonld", node: n, context: ctx, block });
      }
    }
  };

  const finish = (): SchemaDoc => {
    while (textFrames.length > 0) closeFrame(textFrames.pop() as TextFrame);
    return boundSchemaDoc(items, truncated);
  };

  return { openTag, text, closeTag, addJsonLd, finish };
}

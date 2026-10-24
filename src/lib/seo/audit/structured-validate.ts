/**
 * Validateur pur des données structurées d'une page (règles Google, voir `structured-rules.ts`).
 * Déterministe, sans appel externe, ne lève jamais. Ordre des constats : JSON illisible, puis chaque élément de premier niveau
 * dans l'ordre (contexte du bloc, puis règles du nœud, puis nœuds imbriqués), enfin les doublons.
 */
import {
  AVAILABILITIES,
  CROSS_SYNTAX_GROUPS,
  CURRENCIES,
  JOB_LOCATION,
  PROPERTY_FORMATS,
  SINGLE_INSTANCE_GROUPS,
  TYPE_RULES,
  groupOf,
  splitAlternatives,
  type ValueFormat,
} from "./structured-rules";
import {
  FINDING_VALUE_MAX,
  findingCode,
  type SchemaItem,
  type SchemaNode,
  type SchemaSyntax,
  type SchemaValue,
  type StructuredFinding,
  type StructuredKind,
  type StructuredPageInput,
} from "./structured-types";

const MAX_DEPTH = 12;
const MAX_PER_CODE = 3;

// ───────────── Aides sur les nœuds (défensives : le document vient d'un stockage JSON) ─────────────

function isNode(v: unknown): v is SchemaNode {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function typesOf(n: SchemaNode): string[] {
  return Array.isArray(n.types) ? n.types.filter((t): t is string => typeof t === "string") : [];
}

function propsOf(n: SchemaNode): Record<string, SchemaValue[]> {
  return n.props && typeof n.props === "object" ? n.props : {};
}

function valuesOf(n: SchemaNode, prop: string): SchemaValue[] {
  const v = propsOf(n)[prop];
  return Array.isArray(v) ? v : [];
}

/** Référence : aucun type, aucune propriété, seulement un `id`. */
function isRef(n: SchemaNode): boolean {
  return typesOf(n).length === 0 && Object.keys(propsOf(n)).length === 0 && typeof n.id === "string" && n.id !== "";
}

function isPresentValue(v: SchemaValue): boolean {
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "boolean") return true;
  if (isNode(v)) return typesOf(v).length > 0 || Object.keys(propsOf(v)).length > 0 || (typeof v.id === "string" && v.id !== "");
  return false;
}

function hasProp(n: SchemaNode, prop: string): boolean {
  return valuesOf(n, prop).some(isPresentValue);
}

function hasAny(n: SchemaNode, spec: string): boolean {
  return splitAlternatives(spec).some((p) => hasProp(n, p));
}

/** Premier type connu du nœud : [type tel qu'écrit, groupe de règles]. */
function knownType(n: SchemaNode): [string, string] | null {
  for (const t of typesOf(n)) {
    const g = groupOf(t);
    if (g) return [t, g];
  }
  return null;
}

function show(v: SchemaValue): string {
  const s = typeof v === "string" ? v : isNode(v) ? (v.id ?? typesOf(v)[0] ?? "[objet]") : String(v);
  return s.length > FINDING_VALUE_MAX ? s.slice(0, FINDING_VALUE_MAX) : s;
}

// ───────────── Contrôles de format ─────────────

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Horodatage (ms) d'une date ISO 8601 valide, sinon null. Sans fuseau : UTC. */
export function parseIsoDate(s: string): number | null {
  const m = DATE_RE.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return null;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > dim) return null;
  if (m[4] !== undefined) {
    if (Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] !== undefined && Number(m[6]) > 59)) return null;
  }
  const tz = m[7];
  if (tz && tz !== "Z" && (Number(tz.slice(1, 3)) > 23 || Number(tz.slice(4, 6)) > 59)) return null;
  const t = Date.parse(m[4] !== undefined && !tz ? `${s.trim()}Z` : s.trim());
  return Number.isNaN(t) ? null : t;
}

const DURATION_RE = /^P(?:\d+Y)?(?:\d+M)?(?:\d+W)?(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?)?$/;

function isIsoDuration(s: string): boolean {
  const t = s.trim();
  return DURATION_RE.test(t) && t !== "P" && !t.endsWith("T");
}

function numeric(v: SchemaValue | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
}

function priceOk(v: SchemaValue): boolean {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0;
  return typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim());
}

function integerOk(v: SchemaValue, min: number): boolean {
  if (typeof v === "number") return Number.isInteger(v) && v >= min;
  return typeof v === "string" && /^\d+$/.test(v.trim()) && Number(v.trim()) >= min;
}

const CONTEXT_TOKEN_RE = /^https?:\/\/(?:www\.)?schema\.org(?:\/|\/docs\/jsonldcontext\.json)?$/i;

type UrlState = "ok" | "relative" | "invalid";

function urlState(s: string): UrlState {
  const t = s.trim();
  if (/^https?:\/\/[^\s/?#]+[^\s]*$/i.test(t)) {
    try {
      new URL(t);
      return "ok";
    } catch {
      return "invalid";
    }
  }
  if (t.startsWith("/") && !t.startsWith("//") && !/\s/.test(t)) return "relative";
  return "invalid";
}

const FORMAT_DESCRIPTIONS: Record<ValueFormat, string> = {
  url: "une adresse http(s) absolue",
  date: "une date au format ISO 8601",
  duration: "une durée au format ISO 8601 (ex. PT30M)",
  price: "un prix numérique (point décimal, sans symbole monétaire ni séparateur de milliers)",
  currency: "un code devise ISO 4217 connu, en majuscules (ex. XOF, EUR)",
  rating: "une note numérique dans l'intervalle attendu",
  count: "un entier supérieur ou égal à 0",
  position: "un entier supérieur ou égal à 1",
  availability: "une valeur de disponibilité schema.org connue (ex. InStock)",
};

// ───────────── Validation ─────────────

type Walker = {
  syntax: SchemaSyntax;
  emit: (f: StructuredFinding) => void;
};

export function validateStructuredData(input: StructuredPageInput): StructuredFinding[] {
  const out: StructuredFinding[] = [];
  try {
    run(input, out);
  } catch {
    // Jamais d'exception : on rend ce qui a déjà été trouvé.
  }
  return capPerCode(out);
}

function capPerCode(list: StructuredFinding[]): StructuredFinding[] {
  const counts = new Map<string, number>();
  return list.filter((f) => {
    const n = (counts.get(f.code) ?? 0) + 1;
    counts.set(f.code, n);
    return n <= MAX_PER_CODE;
  });
}

function make(kind: StructuredKind, type: string, property: string | null, syntax: SchemaSyntax | null, message: string, value: string | null): StructuredFinding {
  return { kind, code: findingCode(kind, type, property), type, property, syntax, message, value: value === null ? null : value.slice(0, FINDING_VALUE_MAX) };
}

function run(input: StructuredPageInput, out: StructuredFinding[]): void {
  const count = Number(input?.jsonInvalidCount) || 0;
  if (count > 0) {
    out.push(
      make("json-invalid", "general", null, "jsonld", count === 1 ? "1 bloc JSON-LD est illisible (JSON invalide)." : `${count} blocs JSON-LD sont illisibles (JSON invalide).`, null),
    );
  }
  const doc = input?.doc;
  if (!doc || !Array.isArray(doc.items)) return;
  const items: SchemaItem[] = doc.items.filter((it) => it && isNode(it.node));

  const byId = indexNodes(items);
  const visited = new WeakSet<object>();
  const contextDone = new Set<string>();

  items.forEach((item, idx) => {
    // @context : une fois par bloc JSON-LD.
    if (item.context !== undefined) {
      const key = String(item.block ?? `i${idx}`);
      if (!contextDone.has(key)) {
        contextDone.add(key);
        const f = contextFinding(item);
        if (f) out.push(f);
      }
    }
    // Dédoublonnage (code, syntaxe, valeur) par élément de premier niveau.
    const seen = new Set<string>();
    const w: Walker = {
      syntax: item.syntax,
      emit: (f) => {
        const k = `${f.code}|${f.syntax}|${f.value ?? ""}`;
        if (seen.has(k)) return;
        seen.add(k);
        out.push(f);
      },
    };
    walk(item.node, false, 0, w, byId, visited);
  });

  duplicates(items, out);
}

function contextFinding(item: SchemaItem): StructuredFinding | null {
  const ctx = item.context;
  if (ctx === null) return make("context-invalid", "general", null, item.syntax, "@context absent : le bloc JSON-LD doit déclarer « https://schema.org ».", null);
  if (typeof ctx !== "string") return null;
  const ok = ctx.split(/\s+/).some((t) => CONTEXT_TOKEN_RE.test(t));
  if (ok) return null;
  return make("context-invalid", "general", null, item.syntax, `@context erroné : « ${ctx.trim().slice(0, 80)} » n'est pas schema.org.`, ctx.trim() === "" ? null : ctx.trim());
}

/** Tous les nœuds portant un `id` (premier niveau et imbriqués, hors références), bornés par la profondeur. */
function indexNodes(items: SchemaItem[]): Map<string, SchemaNode> {
  const map = new Map<string, SchemaNode>();
  const seen = new WeakSet<object>();
  const visit = (n: SchemaNode, depth: number): void => {
    if (depth > MAX_DEPTH || seen.has(n)) return;
    seen.add(n);
    if (typeof n.id === "string" && n.id !== "" && !isRef(n) && !map.has(n.id)) map.set(n.id, n);
    for (const vals of Object.values(propsOf(n))) {
      if (!Array.isArray(vals)) continue;
      for (const v of vals) if (isNode(v)) visit(v, depth + 1);
    }
  };
  for (const it of items) visit(it.node, 0);
  return map;
}

function resolve(v: SchemaValue, byId: Map<string, SchemaNode>): SchemaNode | null {
  if (!isNode(v)) return null;
  if (isRef(v)) return byId.get(v.id as string) ?? null;
  return v;
}

function walk(node: SchemaNode, nested: boolean, depth: number, w: Walker, byId: Map<string, SchemaNode>, visited: WeakSet<object>): void {
  if (depth > MAX_DEPTH || visited.has(node) || isRef(node)) return;
  visited.add(node);

  const known = knownType(node);
  if (known) checkNode(node, known[0], known[1], nested, w, byId);

  for (const vals of Object.values(propsOf(node))) {
    if (!Array.isArray(vals)) continue;
    for (const v of vals) if (isNode(v) && !isRef(v)) walk(v, true, depth + 1, w, byId, visited);
  }
}

function typeLabel(type: string): string {
  return type;
}

function checkNode(node: SchemaNode, type: string, group: string, nested: boolean, w: Walker, byId: Map<string, SchemaNode>): void {
  const rule = TYPE_RULES[group];
  if (!rule) return;
  const T = typeLabel(type);

  const alt = (spec: string): string => {
    const [first, ...others] = splitAlternatives(spec);
    return others.length ? `« ${first} » (ou ${others.map((o) => `« ${o} »`).join(", ")})` : `« ${first} »`;
  };

  // Propriétés requises.
  for (const spec of rule.required) {
    const unless = rule.requiredUnless?.[spec];
    if (unless && hasAny(node, unless)) continue;
    if (!hasAny(node, spec)) {
      w.emit(make("required-missing", T, splitAlternatives(spec)[0], w.syntax, `Propriété requise ${alt(spec)} absente du type ${T}.`, null));
    }
  }
  if (group === "JobPosting") {
    const tele = valuesOf(node, JOB_LOCATION.typeProperty).some((v) => typeof v === "string" && v.trim().toUpperCase() === JOB_LOCATION.telecommuteValue);
    const need = tele ? JOB_LOCATION.telecommute : JOB_LOCATION.normal;
    if (!hasProp(node, need)) {
      w.emit(make("required-missing", T, need, w.syntax, `Propriété requise « ${need} » absente du type ${T}${tele ? " (offre en télétravail)" : ""}.`, null));
    }
  }

  // Propriétés recommandées.
  const recommended = [...rule.recommended, ...(nested ? [] : (rule.recommendedTopLevelOnly ?? []))];
  for (const spec of recommended) {
    if (!hasAny(node, spec)) {
      w.emit(make("recommended-missing", T, splitAlternatives(spec)[0], w.syntax, `Propriété recommandée ${alt(spec)} absente du type ${T}.`, null));
    }
  }

  // Formats de valeur, références « # » introuvables.
  for (const [prop, vals] of Object.entries(propsOf(node))) {
    if (!Array.isArray(vals)) continue;
    const fmt = PROPERTY_FORMATS[prop];
    for (const v of vals) {
      if (isNode(v) && isRef(v) && (v.id as string).startsWith("#") && !byId.has(v.id as string)) {
        w.emit(make("inconsistent", T, prop, w.syntax, `Référence « ${v.id} » de la propriété « ${prop} » introuvable dans le document.`, show(v)));
      }
      if (fmt && (!fmt.groups || fmt.groups.includes(group))) checkFormat(node, T, prop, fmt.format, v, w, byId);
    }
  }

  checkConsistency(node, T, group, w, byId);
}

function checkFormat(node: SchemaNode, T: string, prop: string, format: ValueFormat, v: SchemaValue, w: Walker, byId: Map<string, SchemaNode>): void {
  const bad = (value: SchemaValue): void => {
    w.emit(make("invalid-value", T, prop, w.syntax, `Valeur invalide pour « ${prop} » : « ${show(value)} » n'est pas ${FORMAT_DESCRIPTIONS[format]}.`, show(value)));
  };

  if (format === "url") {
    if (isNode(v)) {
      // Nœud (ImageObject, etc.) : on valide son `url` s'il n'est pas lui-même validé par ses propres règles.
      const target = resolve(v, byId);
      if (target && !knownType(target)) {
        for (const u of valuesOf(target, "url")) {
          if (typeof u !== "string") continue;
          urlCheck(u, typesOf(target)[0] ?? T, "url", w);
        }
      }
      return;
    }
    if (typeof v !== "string") return bad(v);
    if (v.trim() === "") return;
    urlCheck(v, T, prop, w);
    return;
  }

  if (isNode(v)) return;
  if (typeof v === "string" && v.trim() === "") return;

  switch (format) {
    case "date":
      if (typeof v !== "string" || parseIsoDate(v) === null) bad(v);
      return;
    case "duration":
      if (typeof v !== "string" || !isIsoDuration(v)) bad(v);
      return;
    case "price":
      if (!priceOk(v)) bad(v);
      return;
    case "currency":
      if (typeof v !== "string" || !CURRENCIES.has(v.trim()) || v.trim() !== v) bad(v);
      return;
    case "count":
      if (!integerOk(v, 0)) bad(v);
      return;
    case "position":
      if (!integerOk(v, 1)) bad(v);
      return;
    case "availability": {
      const s = typeof v === "string" ? v.trim().replace(/^https?:\/\/schema\.org\//i, "") : "";
      if (!AVAILABILITIES.has(s)) bad(v);
      return;
    }
    case "rating": {
      const n = numeric(v);
      const worst = numeric(valuesOf(node, "worstRating")[0]) ?? 1;
      const best = numeric(valuesOf(node, "bestRating")[0]) ?? 5;
      if (n === null || n < worst || n > best) {
        w.emit(make("invalid-value", T, prop, w.syntax, `Valeur invalide pour « ${prop} » : « ${show(v)} » n'est pas une note numérique comprise entre ${worst} et ${best}.`, show(v)));
      }
      return;
    }
  }
}

function urlCheck(s: string, T: string, prop: string, w: Walker): void {
  const state = urlState(s);
  if (state === "ok") return;
  const shown = s.length > FINDING_VALUE_MAX ? s.slice(0, FINDING_VALUE_MAX) : s;
  if (state === "relative") {
    w.emit(make("inconsistent", T, prop, w.syntax, `Adresse relative pour « ${prop} » : « ${shown} » devrait être une adresse absolue (https://…).`, shown));
  } else {
    w.emit(make("invalid-value", T, prop, w.syntax, `Valeur invalide pour « ${prop} » : « ${shown} » n'est pas ${FORMAT_DESCRIPTIONS.url}.`, shown));
  }
}

function firstDate(node: SchemaNode, prop: string): number | null {
  const v = valuesOf(node, prop)[0];
  return typeof v === "string" ? parseIsoDate(v) : null;
}

function checkConsistency(node: SchemaNode, T: string, group: string, w: Walker, byId: Map<string, SchemaNode>): void {
  const inconsistent = (prop: string, message: string, value: string | null): void => {
    w.emit(make("inconsistent", T, prop, w.syntax, message, value));
  };
  const reversed = (later: string, earlier: string, label: string): void => {
    const a = firstDate(node, later);
    const b = firstDate(node, earlier);
    if (a !== null && b !== null && a < b) {
      inconsistent(later, `Incohérence : « ${later} » est antérieure à « ${earlier} » (${label}).`, show(valuesOf(node, later)[0]));
    }
  };

  switch (group) {
    case "AggregateRating": {
      if (!hasProp(node, "ratingValue")) return;
      for (const p of ["ratingCount", "reviewCount"]) {
        if (valuesOf(node, p).some((v) => numeric(v) === 0)) {
          inconsistent(p, `Incohérence : « ${p} » vaut 0 alors qu'une note « ratingValue » est fournie.`, "0");
        }
      }
      return;
    }
    case "Event":
      return reversed("endDate", "startDate", "l'événement se termine avant de commencer");
    case "JobPosting":
      return reversed("validThrough", "datePosted", "l'offre expire avant sa publication");
    case "Article":
      return reversed("dateModified", "datePublished", "modifié avant d'être publié");
    case "AggregateOffer": {
      const low = numeric(valuesOf(node, "lowPrice")[0]);
      const high = numeric(valuesOf(node, "highPrice")[0]);
      if (low !== null && high !== null && low > high) {
        inconsistent("lowPrice", `Incohérence : « lowPrice » (${low}) est supérieur à « highPrice » (${high}).`, String(low));
      }
      return;
    }
    case "BreadcrumbList":
      return checkBreadcrumb(node, T, w, byId);
  }
}

function checkBreadcrumb(node: SchemaNode, T: string, w: Walker, byId: Map<string, SchemaNode>): void {
  const entries: { node: SchemaNode; pos: number | null }[] = [];
  for (const v of valuesOf(node, "itemListElement")) {
    const n = resolve(v, byId);
    if (!n) continue;
    entries.push({ node: n, pos: numeric(valuesOf(n, "position")[0]) });
  }
  const positions = entries.map((e) => e.pos).filter((p): p is number => p !== null);

  // Positions : à partir de 1, sans doublon, consécutives.
  if (positions.length > 0) {
    const sorted = [...positions].sort((a, b) => a - b);
    const hasDup = sorted.some((p, i) => i > 0 && p === sorted[i - 1]);
    const consecutive = sorted.every((p, i) => p === i + 1);
    if (hasDup || !consecutive) {
      w.emit(
        make(
          "inconsistent",
          T,
          "itemListElement",
          w.syntax,
          hasDup
            ? "Incohérence : des positions du fil d'Ariane sont dupliquées."
            : "Incohérence : les positions du fil d'Ariane ne sont pas consécutives à partir de 1.",
          sorted.join(", "),
        ),
      );
    }
  }

  // `item` (adresse) requis sauf pour le dernier élément (position maximale).
  if (entries.length > 1 && positions.length > 0) {
    const max = Math.max(...positions);
    for (const e of entries) {
      if (e.pos !== null && e.pos === max) continue;
      if (!hasProp(e.node, "item")) {
        w.emit(make("required-missing", "ListItem", "item", w.syntax, "Propriété requise « item » absente du type ListItem (obligatoire sauf pour le dernier élément).", null));
      }
    }
  }
}

function duplicates(items: SchemaItem[], out: StructuredFinding[]): void {
  const done = new Set<string>();
  const counts = new Map<string, number>();
  const syntaxesByGroup = new Map<string, Set<SchemaSyntax>>();

  for (const item of items) {
    const known = knownType(item.node);
    if (!known) continue;
    const group = known[1];

    if (SINGLE_INSTANCE_GROUPS.includes(group)) {
      const key = `${item.syntax}|${group}|${item.node.id ?? ""}`;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      if (n === 2 && !done.has(group)) {
        done.add(group);
        out.push(make("duplicate", group, null, item.syntax, `Le type « ${group} » est déclaré plusieurs fois sur la page (même identifiant ou sans identifiant).`, null));
      }
    }
    if (CROSS_SYNTAX_GROUPS.includes(group)) {
      const set = syntaxesByGroup.get(group) ?? new Set<SchemaSyntax>();
      set.add(item.syntax);
      syntaxesByGroup.set(group, set);
    }
  }

  for (const [group, set] of syntaxesByGroup) {
    if (set.has("jsonld") && (set.has("microdata") || set.has("rdfa")) && !done.has(group)) {
      done.add(group);
      const other = set.has("microdata") ? "microdata" : "rdfa";
      out.push(make("duplicate", group, null, other, `Le type « ${group} » est déclaré à la fois en JSON-LD et en ${other === "microdata" ? "microdonnées" : "RDFa"}.`, null));
    }
  }
}

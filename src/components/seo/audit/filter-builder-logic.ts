import {
  AUDIT_PAGE_FIELDS,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_DEPTH,
  OPERATOR_LABELS,
  VALUELESS_OPERATORS,
  getPageField,
  isFilterGroup,
  parsePageFilter,
  type AuditPageField,
  type FieldType,
  type FilterCondition,
  type FilterGroup,
  type FilterNode,
  type FilterOperator,
  type FilterValue,
  type ParsePageFilterResult,
} from "@/lib/seo/audit/types-filter";
import type { AuditPageData } from "@/lib/seo/audit/types";

/**
 * Logique pure du constructeur de filtres ET / OU. Toutes les fonctions renvoient un nouvel arbre :
 * l'arbre reçu n'est jamais modifié. Un nœud est adressé par son chemin d'indices depuis le groupe racine
 * ([] = la racine, [1, 0] = premier enfant du deuxième enfant de la racine).
 */

export type FilterPath = readonly number[];

/** Résultat d'une édition qui peut être refusée (limites de profondeur ou de nombre de conditions). */
export type FilterEditResult = { ok: true; filter: FilterGroup } | { ok: false; error: string };

/** Champ, opérateur et valeur d'une condition neuve. */
export const DEFAULT_CONDITION_FIELD: keyof AuditPageData = "statusCode";
export const DEFAULT_CONDITION_OP: FilterOperator = "gte";
export const DEFAULT_CONDITION_VALUE = 400;

/** Condition par défaut, valide : « Code HTTP est supérieur ou égal à 400 ». */
export function createDefaultCondition(): FilterCondition {
  return { field: DEFAULT_CONDITION_FIELD, op: DEFAULT_CONDITION_OP, value: DEFAULT_CONDITION_VALUE };
}

/** Groupe sans enfant (invalide tant qu'on n'y ajoute pas de condition). */
export function createEmptyGroup(combinator: "and" | "or" = "and"): FilterGroup {
  return { combinator, children: [] };
}

/** Filtre de départ valide : un groupe ET avec la condition par défaut. */
export function createDefaultFilter(): FilterGroup {
  return { combinator: "and", children: [createDefaultCondition()] };
}

function fieldOf(key: string): AuditPageField {
  return getPageField(key) ?? getPageField(DEFAULT_CONDITION_FIELD)!;
}

/** Valeur initiale d'un champ pour un opérateur qui en demande une. */
export function defaultValueFor(type: FieldType): FilterValue {
  if (type === "number") return 0;
  if (type === "boolean") return true;
  return "";
}

function isValueless(op: FilterOperator): boolean {
  return VALUELESS_OPERATORS.includes(op);
}

/** Nœud situé au chemin donné, ou undefined si le chemin ne mène à rien. */
export function getNodeAt(root: FilterGroup, path: FilterPath): FilterNode | undefined {
  let node: FilterNode = root;
  for (const i of path) {
    if (!isFilterGroup(node)) return undefined;
    const next: FilterNode | undefined = node.children[i];
    if (!next) return undefined;
    node = next;
  }
  return node;
}

/** Remplace le nœud au chemin donné par le résultat de `fn` ; chemin invalide : arbre inchangé. */
function updateAt(node: FilterNode, path: FilterPath, fn: (n: FilterNode) => FilterNode): FilterNode {
  if (path.length === 0) return fn(node);
  if (!isFilterGroup(node)) return node;
  const [head, ...rest] = path;
  const child = node.children[head];
  if (!child) return node;
  const children = node.children.slice();
  children[head] = updateAt(child, rest, fn);
  return { ...node, children };
}

function updateGroupAt(root: FilterGroup, path: FilterPath, fn: (g: FilterGroup) => FilterGroup): FilterGroup {
  return updateAt(root, path, (n) => (isFilterGroup(n) ? fn(n) : n)) as FilterGroup;
}

function updateConditionAt(root: FilterGroup, path: FilterPath, fn: (c: FilterCondition) => FilterCondition): FilterGroup {
  return updateAt(root, path, (n) => (isFilterGroup(n) ? n : fn(n))) as FilterGroup;
}

/** Nombre de conditions (feuilles) d'un nœud. */
export function countConditions(node: FilterNode): number {
  return isFilterGroup(node) ? node.children.reduce((n, c) => n + countConditions(c), 0) : 1;
}

/** Profondeur d'un arbre : un groupe racine sans sous-groupe vaut 1. */
export function filterDepth(node: FilterNode): number {
  if (!isFilterGroup(node)) return 0;
  return 1 + node.children.reduce((m, c) => Math.max(m, filterDepth(c)), 0);
}

/** Niveau d'un groupe adressé par son chemin : la racine est au niveau 1. */
export function groupLevel(path: FilterPath): number {
  return path.length + 1;
}

const MSG_TROP_PROFOND = `Un filtre compte ${MAX_FILTER_DEPTH} niveaux de groupes au plus.`;
const MSG_TROP_CONDITIONS = `Un filtre compte ${MAX_FILTER_CONDITIONS} conditions au plus.`;

/** Vrai si l'on peut ajouter une condition (limite globale de conditions). */
export function canAddCondition(root: FilterGroup): boolean {
  return countConditions(root) < MAX_FILTER_CONDITIONS;
}

/** Vrai si l'on peut ajouter un sous-groupe dans le groupe adressé (profondeur et nombre de conditions). */
export function canAddGroup(root: FilterGroup, groupPath: FilterPath): boolean {
  return groupLevel(groupPath) + 1 <= MAX_FILTER_DEPTH && canAddCondition(root);
}

/** Ajoute une condition (par défaut : Code HTTP ≥ 400) à la fin du groupe adressé. */
export function addCondition(root: FilterGroup, groupPath: FilterPath, condition: FilterCondition = createDefaultCondition()): FilterEditResult {
  const cible = getNodeAt(root, groupPath);
  if (!cible || !isFilterGroup(cible)) return { ok: false, error: "Le groupe visé n'existe pas." };
  if (!canAddCondition(root)) return { ok: false, error: MSG_TROP_CONDITIONS };
  return { ok: true, filter: updateGroupAt(root, groupPath, (g) => ({ ...g, children: [...g.children, condition] })) };
}

/** Ajoute un sous-groupe (contenant déjà une condition par défaut, donc valide) à la fin du groupe adressé. */
export function addGroup(root: FilterGroup, groupPath: FilterPath, combinator: "and" | "or" = "or"): FilterEditResult {
  const cible = getNodeAt(root, groupPath);
  if (!cible || !isFilterGroup(cible)) return { ok: false, error: "Le groupe visé n'existe pas." };
  if (groupLevel(groupPath) + 1 > MAX_FILTER_DEPTH) return { ok: false, error: MSG_TROP_PROFOND };
  if (!canAddCondition(root)) return { ok: false, error: MSG_TROP_CONDITIONS };
  const sousGroupe: FilterGroup = { combinator, children: [createDefaultCondition()] };
  return { ok: true, filter: updateGroupAt(root, groupPath, (g) => ({ ...g, children: [...g.children, sousGroupe] })) };
}

/**
 * Retire le nœud adressé. Un sous-groupe qui se retrouve vide est retiré à son tour ; la racine n'est jamais
 * retirée (elle peut devenir vide). Chemin invalide ou racine : arbre inchangé.
 */
export function removeNode(root: FilterGroup, path: FilterPath): FilterGroup {
  if (path.length === 0 || !getNodeAt(root, path)) return root;
  const parentPath = path.slice(0, -1);
  const index = path[path.length - 1];
  const next = updateGroupAt(root, parentPath, (g) => ({ ...g, children: g.children.filter((_, i) => i !== index) }));
  const parent = getNodeAt(next, parentPath);
  if (parentPath.length > 0 && parent && isFilterGroup(parent) && parent.children.length === 0) return removeNode(next, parentPath);
  return next;
}

/** Change le champ d'une condition : opérateur et valeur sont conservés s'ils restent compatibles, sinon réinitialisés. */
export function setConditionField(root: FilterGroup, path: FilterPath, fieldKey: keyof AuditPageData): FilterGroup {
  const field = getPageField(fieldKey);
  if (!field) return root;
  return updateConditionAt(root, path, (c) => {
    const op = field.operators.includes(c.op) ? c.op : field.operators[0];
    if (isValueless(op)) return { field: field.key, op };
    const attendu = field.type === "number" ? "number" : field.type === "boolean" ? "boolean" : "string";
    const garde = c.value !== undefined && typeof c.value === attendu && op === c.op;
    return { field: field.key, op, value: garde ? c.value : defaultValueFor(field.type) };
  });
}

/** Change l'opérateur : supprime la valeur pour « est vide » / « n'est pas vide », en fournit une sinon. */
export function setConditionOperator(root: FilterGroup, path: FilterPath, op: FilterOperator): FilterGroup {
  return updateConditionAt(root, path, (c) => {
    const field = fieldOf(c.field);
    if (!field.operators.includes(op)) return c;
    if (isValueless(op)) return { field: c.field, op };
    return { field: c.field, op, value: c.value ?? defaultValueFor(field.type) };
  });
}

/**
 * Convertit une saisie selon le type du champ. Nombre : accepte la virgule décimale, renvoie undefined si la saisie
 * n'est pas un nombre. Booléen : true/false, « oui »/« non », « 1 »/« 0 ». Texte et liste : texte tel quel, borné à 500 caractères.
 */
export function coerceValue(type: FieldType, raw: string | number | boolean | null | undefined): FilterValue | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (type === "number") {
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
    if (typeof raw === "boolean") return raw ? 1 : 0;
    const t = raw.trim().replace(",", ".");
    if (t === "") return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : undefined;
  }
  if (type === "boolean") {
    if (typeof raw === "boolean") return raw;
    const t = String(raw).trim().toLowerCase();
    if (["true", "oui", "1"].includes(t)) return true;
    if (["false", "non", "0"].includes(t)) return false;
    return undefined;
  }
  return String(raw).slice(0, 500);
}

/** Change la valeur d'une condition, convertie selon le type du champ (sans effet si l'opérateur n'attend pas de valeur). */
export function setConditionValue(root: FilterGroup, path: FilterPath, raw: string | number | boolean | null | undefined): FilterGroup {
  return updateConditionAt(root, path, (c) => {
    if (isValueless(c.op)) return c;
    const value = coerceValue(fieldOf(c.field).type, raw);
    return value === undefined ? { field: c.field, op: c.op } : { field: c.field, op: c.op, value };
  });
}

/** Définit le combinateur (ET / OU) du groupe adressé. */
export function setCombinator(root: FilterGroup, groupPath: FilterPath, combinator: "and" | "or"): FilterGroup {
  return updateGroupAt(root, groupPath, (g) => (g.combinator === combinator ? g : { ...g, combinator }));
}

/** Bascule ET <-> OU sur le groupe adressé. */
export function toggleCombinator(root: FilterGroup, groupPath: FilterPath): FilterGroup {
  return updateGroupAt(root, groupPath, (g) => ({ ...g, combinator: g.combinator === "and" ? "or" : "and" }));
}

/** Opérateurs de recherche dans un texte : le moteur refuse « % » et « _ » dans leur valeur (jokers LIKE non neutralisés). */
export const WILDCARD_RESTRICTED_OPERATORS: readonly FilterOperator[] = ["contains", "notContains", "startsWith", "endsWith"];

/** Aide affichée sous la valeur pour ces opérateurs. */
export const WILDCARD_HELP = "Les caractères % et _ ne sont pas acceptés dans cette recherche.";

/** Vrai si l'opérateur est une recherche dans un texte (ou une liste) qui n'accepte pas « % » ni « _ ». */
export function isWildcardRestricted(op: FilterOperator): boolean {
  return WILDCARD_RESTRICTED_OPERATORS.includes(op);
}

function firstWildcardError(node: FilterNode): string | null {
  if (isFilterGroup(node)) {
    for (const c of node.children) {
      const e = firstWildcardError(c);
      if (e) return e;
    }
    return null;
  }
  const field = getPageField(node.field);
  if (!field || (field.type !== "text" && field.type !== "list")) return null;
  if (!isWildcardRestricted(node.op) || typeof node.value !== "string") return null;
  return /[%_]/.test(node.value) ? `« ${field.label} » : les caractères % et _ ne sont pas acceptés dans cette recherche.` : null;
}

/** Valide un filtre : contrat partagé, puis refus local de « % » et « _ » dans les recherches de texte ; message français renvoyé tel quel. */
export function validateFilter(filter: FilterGroup): ParsePageFilterResult {
  const base = parsePageFilter(filter);
  if (!base.ok) return base;
  const local = firstWildcardError(filter);
  return local ? { ok: false, error: local } : base;
}

function describeValue(field: AuditPageField, value: FilterValue | undefined): string {
  if (value === undefined) return "…";
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (field.type === "number") return String(value);
  return `« ${value} »`;
}

function describeNode(node: FilterNode, imbrique: boolean): string {
  if (!isFilterGroup(node)) {
    const field = getPageField(node.field);
    const libelle = field?.label ?? node.field;
    const op = OPERATOR_LABELS[node.op];
    if (isValueless(node.op) || !field) return `${libelle} ${op}`;
    return `${libelle} ${op} ${describeValue(field, node.value)}`;
  }
  if (node.children.length === 0) return "(aucune condition)";
  const mot = node.combinator === "and" ? " ET " : " OU ";
  const texte = node.children.map((c) => describeNode(c, true)).join(mot);
  return imbrique && node.children.length > 1 ? `(${texte})` : texte;
}

/** Phrase lisible du filtre : « Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui ». */
export function describeFilter(filter: FilterGroup): string {
  return describeNode(filter, false);
}

/** Champs proposés dans le sélecteur de champ, dans l'ordre du contrat. */
export const FILTER_FIELD_OPTIONS = AUDIT_PAGE_FIELDS.map((f) => ({ value: f.key as string, label: f.label }));

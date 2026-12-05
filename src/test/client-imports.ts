/**
 * Garde-fou « frontière client / serveur » : parcours du graphe d'imports depuis les modules `"use client"`.
 *
 * Un module client qui atteint, même par ricochet ou par `import()` dynamique, un module réservé au serveur (client Prisma,
 * modules `node:*`…) ne casse ni le typage ni les tests : Turbopack ne produit simplement pas la page, sans message.
 * La logique est ici (lecteur de fichiers injectable, donc testable sur un mini-graphe synthétique) ; les tests l'appellent.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

export const SRC = resolve("src");

/** Accès aux fichiers, injectable : `read` renvoie `undefined` si le fichier n'existe pas. */
export interface FileReader {
  read(file: string): string | undefined;
}

/** Lecteur du disque, avec cache (chaque fichier n'est lu qu'une fois). */
export function diskReader(): FileReader {
  const cache = new Map<string, string | undefined>();
  return {
    read(file) {
      if (!cache.has(file)) cache.set(file, existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : undefined);
      return cache.get(file);
    },
  };
}

/** Lecteur sur un graphe synthétique : clés = chemins complets. */
export function memoryReader(files: Record<string, string>): FileReader {
  return { read: (file) => files[file] };
}

const NODE_BUILTINS = new Set(builtinModules);

/** Paquets du dépôt utilisés côté serveur seulement (courriel, Google, navigateur piloté, base SQLite). */
const SERVER_ONLY_PACKAGES = ["better-sqlite3", "@googleapis/gmail", "google-auth-library", "imapflow", "mailparser", "nodemailer", "puppeteer-core"];

/** Spécificateurs de paquets réservés au serveur. */
export function isServerPackage(spec: string): boolean {
  return (
    spec.startsWith("node:") ||
    NODE_BUILTINS.has(spec.split("/")[0]!) ||
    spec.startsWith("@prisma/") ||
    spec === "server-only" ||
    spec === "next/headers" ||
    SERVER_ONLY_PACKAGES.some((p) => spec === p || spec.startsWith(p + "/"))
  );
}

const rel = (src: string, file: string) => relative(src, file).split("\\").join("/");

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** Résout un import local (`@/…` ou relatif) vers un fichier TypeScript ; `null` pour un paquet ou un fichier non TypeScript. */
function resolveLocal(reader: FileReader, src: string, from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(src, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(from, "..", spec);
  else return null;
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (/\.tsx?$/.test(candidate) && reader.read(candidate) !== undefined) return candidate;
  }
  return null;
}

/** Vrai si tous les noms importés ou réexportés sont des types : l'import disparaît du code produit. */
function onlyTypes(elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>): boolean {
  return elements.length > 0 && elements.every((e) => e.isTypeOnly);
}

/** Imports conservés à l'exécution : statiques, réexportations, `import()` dynamiques et `require()` (les imports de types sont ignorés). */
export function runtimeImports(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const typeOnly =
        clause !== undefined &&
        (clause.isTypeOnly || (!clause.name && clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings) && onlyTypes(clause.namedBindings.elements)));
      if (!typeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const typeOnly = node.isTypeOnly || (node.exportClause !== undefined && ts.isNamedExports(node.exportClause) && onlyTypes(node.exportClause.elements));
      if (!typeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteralLike(arg)) specs.push(arg.text);
    }
    else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteralLike(arg)) specs.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

/** Vrai si la première instruction du texte est la directive `"use client"` (commentaires de tête tolérés). */
export function hasUseClientDirective(text: string): boolean {
  return /^\s*(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(text);
}

/** Fichiers source TypeScript (hors tests) d'un dossier, récursivement. */
export function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : listSources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** Modules `"use client"` parmi les fichiers donnés. */
export function clientModules(files: string[], reader: FileReader): string[] {
  return files.filter((f) => hasUseClientDirective(reader.read(f) ?? ""));
}

export interface ServerImportOptions {
  reader: FileReader;
  /** Racine `src` (alias `@/`). */
  src?: string;
  /**
   * Analyses déjà faites (imports de chaque fichier, résolution de chaque import). À partager entre les modules client d'un même
   * parcours : sans lui, chaque module ré-analyse tout le graphe. Il dépend du lecteur et de `src` : ne pas le réutiliser avec d'autres.
   */
  cache?: ImportGraphCache;
}

/** Cache des analyses d'imports, commun à plusieurs points d'entrée (même lecteur, même `src`). */
export interface ImportGraphCache {
  imports: Map<string, string[]>;
  /** Clé « fichier importeur \0 spécificateur » ; null = import non local. */
  resolved: Map<string, string | null>;
}

export const createImportGraphCache = (): ImportGraphCache => ({ imports: new Map(), resolved: new Map() });

/** Chaînes d'imports (« a → b → cible ») qui mènent d'`entry` à un module réservé au serveur (une par cible, la plus courte). */
export function serverImportChains(entry: string, { reader, src = SRC, cache = createImportGraphCache() }: ServerImportOptions): string[] {
  const isServerFile = (file: string) => {
    const r = rel(src, file);
    return r === "lib/db.ts" || r.startsWith("generated/");
  };
  const importsOf = (file: string) => {
    let specs = cache.imports.get(file);
    if (!specs) cache.imports.set(file, (specs = runtimeImports(file, reader.read(file) ?? "")));
    return specs;
  };
  const resolveCached = (file: string, spec: string) => {
    const key = `${file}\0${spec}`;
    let target = cache.resolved.get(key);
    if (target === undefined) cache.resolved.set(key, (target = resolveLocal(reader, src, file, spec)));
    return target;
  };
  const start = resolve(entry);
  const parent = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  const chains: string[] = [];
  const chainTo = (file: string): string[] => {
    const out: string[] = [];
    for (let f: string | null | undefined = file; f; f = parent.get(f)) out.unshift(rel(src, f));
    return out;
  };
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const spec of importsOf(file)) {
      if (isServerPackage(spec) || spec.startsWith("@/generated/")) {
        chains.push([...chainTo(file), spec].join(" → "));
        continue;
      }
      const target = resolveCached(file, spec);
      if (!target || parent.has(target)) continue;
      parent.set(target, file);
      if (isServerFile(target)) {
        chains.push(chainTo(target).join(" → "));
        continue;
      }
      queue.push(target);
    }
  }
  return chains;
}

/** Toutes les violations (chaînes complètes) des modules client donnés, dédoublonnées. Un seul cache d'analyse pour tous les modules. */
export function findViolations(entries: string[], opts: ServerImportOptions): string[] {
  const shared = { ...opts, cache: opts.cache ?? createImportGraphCache() };
  return [...new Set(entries.flatMap((e) => serverImportChains(e, shared)))];
}

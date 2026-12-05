/**
 * Frontière client / serveur du menu, de Search Console, du trafic, du tableau de bord, des paramètres et des contenus.
 *
 * Un composant client (`"use client"`) qui atteint, même par ricochet ou par un `import()` dynamique, un module réservé au
 * serveur (client Prisma, modules `node:*`…) n'échoue ni au typage ni aux tests : en développement, la page n'est
 * simplement pas produite. Ce test parcourt le graphe des imports de chaque module client des dossiers listés
 * et signale le chemin fautif (méthode de `components/seo/writing/client-imports.test.ts`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = resolve("src");
const DIRS = [
  "src/components/seo/shell",
  "src/components/seo/search-console",
  "src/components/seo/trafic",
  "src/components/seo/dashboard",
  "src/app/seo/[siteId]/parametres",
  "src/app/seo/[siteId]/search-console",
  "src/app/seo/[siteId]/trafic",
  "src/app/seo/[siteId]/contenus",
];

/** Spécificateurs de paquets réservés au serveur. */
const NODE_BUILTINS = new Set(builtinModules);
function isServerPackage(spec: string): boolean {
  return (
    spec.startsWith("node:") ||
    NODE_BUILTINS.has(spec.split("/")[0]!) ||
    spec.startsWith("@prisma/") ||
    spec === "server-only" ||
    spec === "next/headers" ||
    spec === "better-sqlite3"
  );
}

/** Fichiers du dépôt réservés au serveur (client Prisma et son code généré). */
function isServerFile(file: string): boolean {
  const rel = relative(SRC, file).split("\\").join("/");
  return rel === "lib/db.ts" || rel.startsWith("generated/");
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** Résout un import local (`@/…` ou relatif) vers un fichier TypeScript ; `null` pour un paquet ou un fichier non TypeScript. */
function resolveLocal(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(from, "..", spec);
  else return null;
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (/\.tsx?$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Vrai si tous les noms importés ou réexportés sont des types : l'import disparaît du code produit. */
function onlyTypes(elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>): boolean {
  return elements.length > 0 && elements.every((e) => e.isTypeOnly);
}

/** Imports conservés à l'exécution : statiques, réexportations et `import()` dynamiques (les imports de types sont ignorés). */
function runtimeImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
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
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

/** Chemins d'imports qui mènent d'`entry` à un module réservé au serveur (un par module fautif, le plus court trouvé). */
function serverImportChains(entry: string): string[] {
  const start = resolve(entry);
  const parent = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  const chains: string[] = [];
  const chainTo = (file: string): string[] => {
    const out: string[] = [];
    for (let f: string | null | undefined = file; f; f = parent.get(f)) out.unshift(relative(SRC, f).split("\\").join("/"));
    return out;
  };
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const spec of runtimeImports(file)) {
      if (isServerPackage(spec) || spec.startsWith("@/generated/")) {
        chains.push([...chainTo(file), spec].join(" → "));
        continue;
      }
      const target = resolveLocal(file, spec);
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

/** Fichiers source (hors tests) d'un dossier, récursivement. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const isClientModule = (file: string) => /^\s*(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(readFileSync(file, "utf8"));

describe("frontière client / serveur des écrans du module SEO (menu, Search Console, trafic, tableau de bord, paramètres, contenus)", () => {
  const present = DIRS.filter((d) => existsSync(d));
  const clientModules = present.flatMap((d) => sources(d)).filter(isClientModule);

  it("repère bien les modules client (le menu et la bascule marque en font partie)", () => {
    const names = clientModules.map((f) => relative(".", f).split("\\").join("/"));
    expect(names).toEqual(expect.arrayContaining(["src/components/seo/shell/seo-nav.tsx", "src/components/seo/search-console/brand-toggle.tsx"]));
  });

  it("aucun module client n'atteint, même par ricochet ou par import dynamique, un module réservé au serveur", () => {
    const offenders = clientModules.flatMap(serverImportChains);
    expect([...new Set(offenders)]).toEqual([]);
  });

  it("le détecteur signale le client Prisma atteint par ricochet (module serveur de lecture des termes de marque)", () => {
    expect(serverImportChains("src/lib/seo/gsc-brand-store.ts")).toContain("lib/seo/gsc-brand-store.ts → lib/db.ts");
  });
});

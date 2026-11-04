/** Static map of a tracked Git revision; never loads application code or secrets. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  if (!args[at + 1] || args[at + 1].startsWith("--")) throw new Error(`Missing value for ${name}`);
  return args[at + 1];
};
const ref = option("--ref", "HEAD");
const git = (...values) => execFileSync("git", values, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).trim();
const sha = git("rev-parse", "--verify", `${ref}^{commit}`);
const short = sha.slice(0, 7);
const out = resolve(root, option("--out", `docs/code-map/${short}`));
const cache = join(root, "node_modules", ".cache", "repository-audit");
const snapshot = join(cache, `source-${short}`);
const cruiserPath = join(root, "tools", "repository-map", "node_modules", "dependency-cruiser", "src", "main", "index.mjs");
if (!existsSync(cruiserPath)) throw new Error("Run: npm ci --prefix tools/repository-map --ignore-scripts --no-audit --no-fund");
mkdirSync(snapshot, { recursive: true });
mkdirSync(out, { recursive: true });
const archive = join(cache, `source-${short}.tar`);
execFileSync("git", ["archive", "--format=tar", `--output=${archive}`, sha], { cwd: root });
execFileSync("tar", ["-xf", archive, "-C", snapshot]);
const files = git("ls-tree", "-r", "--name-only", sha).split("\n").filter(Boolean);
const isTest = (file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const codeFiles = files.filter((file) => /^(src|scripts)\//.test(file) && /\.[cm]?[jt]sx?$/.test(file) && !file.startsWith("src/generated/"));
const sourceFiles = codeFiles.filter((file) => !isTest(file));
const group = (file) => {
  const segments = file.split("/");
  if (file.startsWith("src/lib/seo/")) return segments.slice(0, 4).join("/");
  if (file.startsWith("src/app/api/")) return segments.slice(0, 4).join("/");
  return segments.slice(0, file.startsWith("scripts/") ? 2 : 3).join("/");
};
const inventories = [];
const routes = [];
const groups = new Map();
for (const file of codeFiles) {
  const text = readFileSync(join(snapshot, file), "utf8");
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const symbols = [];
  for (const statement of ast.statements) {
    if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (statement.name?.getText) symbols.push(statement.name.getText(ast));
    if (ts.isVariableStatement(statement)) for (const decl of statement.declarationList.declarations) symbols.push(decl.name.getText(ast));
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      symbols.push(...statement.exportClause.elements.map((element) => element.name.text));
    }
  }
  const client = ast.statements.some((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use client");
  const entry = { file, lines: text.split(/\r?\n/).length, test: isTest(file), client, exports: symbols };
  inventories.push(entry);
  if (!entry.test) {
    const bucket = group(file);
    const current = groups.get(bucket) ?? { files: 0, lines: 0 };
    groups.set(bucket, { files: current.files + 1, lines: current.lines + entry.lines });
  }
  if (/^src\/app\/.*\/(page|route)\.[jt]sx?$/.test(file) || file === "src/app/page.tsx") {
    const kind = /\/route\.[jt]sx?$/.test(file) ? "handler" : "page";
    const url = "/" + file.replace(/^src\/app\//, "").replace(/\/?(page|route)\.[jt]sx?$/, "")
      .split("/").filter((part) => part && !/^\(.+\)$/.test(part) && !part.startsWith("@")).join("/");
    routes.push({ file, url, kind, methods: symbols.filter((s) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(s)) });
  }
}
const schema = readFileSync(join(snapshot, "prisma/schema.prisma"), "utf8");
const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]);
const enums = [...schema.matchAll(/^enum\s+(\w+)\s*\{/gm)].map((m) => m[1]);
const migrations = files.filter((f) => /^prisma\/migrations\/.+\/migration\.sql$/.test(f));
const pkg = JSON.parse(readFileSync(join(snapshot, "package.json"), "utf8"));
const environmentKeys = [...new Set(readFileSync(join(snapshot, ".env.example"), "utf8").split(/\r?\n/)
  .map((line) => /^\s*#?\s*([A-Z][A-Z0-9_]+)=/.exec(line)?.[1]).filter(Boolean))];

process.chdir(snapshot);
const { cruise } = await import(pathToFileURL(cruiserPath).href);
const { output } = await cruise(["src", "scripts"], {
  outputType: "json",
  tsPreCompilationDeps: true,
  tsConfig: { fileName: join(snapshot, "tsconfig.json") },
  doNotFollow: { path: "(^|/)node_modules/|^src/generated/" },
  exclude: "(^|/)node_modules/|^src/generated/|\\.(test|spec)\\.[cm]?[jt]sx?$",
  includeOnly: "^(src|scripts)/",
  ruleSet: { forbidden: [{ name: "circular-import", severity: "warn", from: {}, to: { circular: true } }] },
});
const graph = typeof output === "string" ? JSON.parse(output) : output;
const modules = graph.modules ?? [];
const internal = new Set(sourceFiles);
const incoming = new Map();
const outgoing = new Map();
const links = new Map();
const unresolved = [];
for (const mod of modules) {
  if (!internal.has(mod.source)) continue;
  for (const dep of mod.dependencies ?? []) {
    if (dep.couldNotResolve && (dep.module.startsWith("@/") || dep.module.startsWith("."))) unresolved.push({ from: mod.source, import: dep.module });
    if (!internal.has(dep.resolved)) continue;
    incoming.set(dep.resolved, (incoming.get(dep.resolved) ?? 0) + 1);
    outgoing.set(mod.source, (outgoing.get(mod.source) ?? 0) + 1);
    const from = group(mod.source), to = group(dep.resolved);
    if (from !== to) {
      const key = `${from}\t${to}`;
      links.set(key, (links.get(key) ?? 0) + 1);
    }
  }
}
const rank = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 25).map(([file, count]) => ({ file, count }));
const summary = {
  ref, sha, generatedAt: new Date().toISOString(), trackedFiles: files.length,
  codeFiles: sourceFiles.length, testFiles: codeFiles.length - sourceFiles.length,
  codeLines: inventories.filter((i) => !i.test).reduce((sum, i) => sum + i.lines, 0),
  testLines: inventories.filter((i) => i.test).reduce((sum, i) => sum + i.lines, 0),
  pages: routes.filter((r) => r.kind === "page").length,
  routeHandlers: routes.filter((r) => r.kind === "handler").length,
  explicitHttpMethods: routes.reduce((sum, r) => sum + r.methods.length, 0),
  models: models.length, enums: enums.length, migrations: migrations.length,
  scannedModules: modules.filter((m) => internal.has(m.source)).length,
  circularImportWarnings: (graph.summary?.violations ?? []).filter((v) => v.rule.name === "circular-import"),
  unresolvedInternalImports: unresolved,
  mostImported: rank(incoming), mostDependencies: rank(outgoing),
};
const index = { summary, groups: Object.fromEntries([...groups].sort()), routes, models, enums, migrations, environmentKeys, packageScripts: pkg.scripts, dependencies: pkg.dependencies, files: inventories };
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2) + "\n");
writeFileSync(join(out, "dependencies.json"), JSON.stringify(graph, null, 2) + "\n");
const table = (rows) => rows.map((row) => `| ${row.join(" | ")} |`).join("\n");
const lines = [
  `# Carte du code : ${short}`, "", `Référence : \`${ref}\`, commit \`${sha}\`.`, "",
  "Analyse statique des fichiers suivis : les secrets, la base locale, les fichiers non suivis et les services distants ne sont pas lus. Les lignes incluent commentaires et lignes vides. Les cycles incluent les imports de types. Un import non résolu vers le client Prisma généré est attendu dans cette archive sans génération.", "",
  "| Indicateur | Nombre |", "|---|---:|",
  table([["Fichiers suivis", summary.trackedFiles], ["Fichiers de code src/scripts hors tests", summary.codeFiles], ["Lignes de code", summary.codeLines], ["Fichiers de tests", summary.testFiles], ["Pages", summary.pages], ["Route Handlers", summary.routeHandlers], ["Méthodes HTTP explicites", summary.explicitHttpMethods], ["Modèles Prisma", summary.models], ["Migrations", summary.migrations], ["Modules analysés par dependency-cruiser", summary.scannedModules], ["Avertissements de cycles (types inclus)", summary.circularImportWarnings.length]]), "",
  "## Domaines", "", "| Dossier | Fichiers | Lignes |", "|---|---:|---:|",
  table([...groups].sort().map(([name, values]) => [name, values.files, values.lines])), "",
  "## Points de couplage", "", "| Fichier | Imports entrants |", "|---|---:|",
  table(summary.mostImported.map((r) => [r.file, r.count])), "",
  "## Routes", "", "Les méthodes implicites HEAD/OPTIONS de Next.js ne sont pas comptées.", "",
  "| URL | Type | Méthodes explicites | Fichier |", "|---|---|---|---|",
  table(routes.map((r) => [r.url, r.kind, r.methods.join(", ") || "—", r.file])), "",
  "## Données", "", models.map((m) => `- ${m}`).join("\n"), "",
  "## Fichiers complémentaires", "", "- `index.json` : inventaire exhaustif, exports publics, routes, modèles, migrations, noms des variables d'environnement.",
  "- `dependencies.json` : graphe brut de dependency-cruiser, avec dépendances de types et avertissements.",
  "- `domains.mmd` : graphe agrégé des dépendances les plus fréquentes entre dossiers (une vue filtrée, pas le flux d'exécution).", "",
];
writeFileSync(join(out, "MAP.md"), lines.join("\n"));
const strongest = [...links].sort((a, b) => b[1] - a[1]).slice(0, 55);
const nodes = [...new Set(strongest.flatMap(([key]) => key.split("\t")))];
const mermaid = ["flowchart LR", ...nodes.map((name, i) => `  n${i}["${name}"]`), ...strongest.map(([key, count]) => {
  const [from, to] = key.split("\t");
  return `  n${nodes.indexOf(from)} -->|${count}| n${nodes.indexOf(to)}`;
})];
writeFileSync(join(out, "domains.mmd"), mermaid.join("\n") + "\n");
console.log(JSON.stringify({ ...summary, circularImportWarnings: summary.circularImportWarnings.length, unresolvedInternalImports: summary.unresolvedInternalImports.length, output: relative(root, out) }, null, 2));

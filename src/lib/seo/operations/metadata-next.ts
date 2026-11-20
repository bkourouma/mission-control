import ts from "typescript";

export type NextCorrectionIntent =
  | { kind: "TITLE_FROM_H1"; h1: string }
  | { kind: "DESCRIPTION_FROM_OPENGRAPH" }
  | { kind: "FOLLOW_INTERNAL_REDIRECT"; from: string; to: string; origin: string };

const text = (value: string) => value.replace(/\s+/g, " ").trim();
const name = (node: ts.PropertyName): string | null =>
  ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null;

/** Route unique, sans paramètres ni routes parallèles/interceptions. Un groupe de route n'ajoute pas de segment public. */
export function nextPageSources(paths: string[], pathname: string): string[] {
  if (!pathname.startsWith("/") || /[?#%\\]|\/\//.test(pathname)) return [];
  const wanted = pathname.replace(/\/$/, "") || "/";
  const matches = paths.filter((path) => {
    const parts = path.split("/");
    if (parts[0] === "src") parts.shift();
    if (parts.shift() !== "app" || !/^page\.[jt]sx$/.test(parts.pop() ?? "")) return false;
    if (parts.some((p) => /[\[\]@]/.test(p) || p.startsWith("(.)") || p.startsWith("(..)"))) return false;
    const route = "/" + parts.filter((p) => !/^\([^()]+\)$/.test(p)).join("/");
    return route === wanted;
  });
  return matches.length === 1 ? matches : [];
}

/** Transformations par AST et positions source : aucun remplacement par regex sur du code arbitraire. */
export function correctNextPage(source: string, path: string, intent: NextCorrectionIntent): string | null {
  if (source.length > 200_000 || !/\.[jt]sx$/.test(path)) return null;
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if ((sf as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) return null;
  const edits: { start: number; end: number; value: string }[] = [];
  const visit = (node: ts.Node, fn: (n: ts.Node) => void) => { fn(node); ts.forEachChild(node, (child) => visit(child, fn)); };
  if (intent.kind === "FOLLOW_INTERNAL_REDIRECT") {
    const origin = new URL(intent.origin).origin;
    const from = new URL(intent.from, origin), to = new URL(intent.to, origin);
    if ([from, to].some((u) => u.origin !== origin || u.search || u.hash) || from.href === to.href) return null;
    const linkNames = new Set<string>(["a"]);
    for (const stmt of sf.statements) if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === "next/link" && stmt.importClause?.name) linkNames.add(stmt.importClause.name.text);
    const shadowed = new Set<string>();
    const bindings = (binding: ts.BindingName) => {
      if (ts.isIdentifier(binding)) { if (linkNames.has(binding.text) && binding.text !== "a") shadowed.add(binding.text); }
      else for (const element of binding.elements) if (ts.isBindingElement(element)) bindings(element.name);
    };
    visit(sf, (node) => {
      if (ts.isVariableDeclaration(node) || ts.isParameter(node)) bindings(node.name);
      if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && linkNames.has(node.name.text)) shadowed.add(node.name.text);
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text !== "next/link") {
        if (node.importClause?.name) bindings(node.importClause.name);
        const named = node.importClause?.namedBindings;
        if (named && ts.isNamedImports(named)) for (const element of named.elements) bindings(element.name);
      }
    });
    visit(sf, (node) => {
      if (!(ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) || !ts.isIdentifier(node.tagName) || !linkNames.has(node.tagName.text) || shadowed.has(node.tagName.text)) return;
      // A spread can override href or change a link into another behaviour.
      if (node.attributes.properties.some(ts.isJsxSpreadAttribute)) return;
      const hrefs = node.attributes.properties.filter((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === "href");
      if (hrefs.length !== 1 || !hrefs[0].initializer || !ts.isStringLiteral(hrefs[0].initializer)) return;
      const literal = hrefs[0].initializer;
      if (!literal.text.startsWith("/") || literal.text.startsWith("//")) return;
      const url = new URL(literal.text, origin);
      if (url.href === from.href) edits.push({ start: literal.getStart(sf), end: literal.end, value: JSON.stringify(to.pathname) });
    });
    if (!edits.length || edits.length > 10) return null;
  } else {
    if (sf.statements.some((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && ["use client", "use server"].includes(s.expression.text))) return null;
    const objects: ts.ObjectLiteralExpression[] = [];
    let conflicting = false;
    for (const stmt of sf.statements) {
      if (ts.isExportDeclaration(stmt)) conflicting = true;
      if (ts.isImportDeclaration(stmt)) {
        if (stmt.importClause?.name?.text === "metadata") conflicting = true;
        const named = stmt.importClause?.namedBindings;
        if (named && ts.isNamedImports(named) && named.elements.some((e) => ["metadata", "generateMetadata"].includes(e.name.text))) conflicting = true;
      }
      if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "generateMetadata") conflicting = true;
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        if (decl.name.text === "generateMetadata") conflicting = true;
        if (decl.name.text !== "metadata") continue;
        if (!(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) || !decl.initializer || !ts.isObjectLiteralExpression(decl.initializer)) { conflicting = true; continue; }
        objects.push(decl.initializer);
      }
    }
    if (conflicting || objects.length > 1) return null;
    const object = objects[0];
    // Computed keys, spreads and duplicates make the effective metadata uncertain.
    if (object && (object.properties.some((p) => !ts.isPropertyAssignment(p) || name(p.name) === null) || new Set(object.properties.map((p) => name(p.name!))).size !== object.properties.length)) return null;
    const properties = object?.properties.filter(ts.isPropertyAssignment) ?? [];
    const key = intent.kind === "TITLE_FROM_H1" ? "title" : "description";
    if (properties.some((p) => name(p.name) === key)) return null;
    let value: string;
    if (intent.kind === "TITLE_FROM_H1") {
      value = text(intent.h1);
      if (value.length < 10 || value.length > 65 || /[<>\u0000-\u001f]/.test(value)) return null;
      const h1: string[] = [];
      visit(sf, (node) => {
        if (!ts.isJsxElement(node) || node.openingElement.tagName.getText(sf) !== "h1") return;
        if (node.children.some((child) => !ts.isJsxText(child))) { h1.push(""); return; }
        h1.push(text(node.children.map((child) => child.getText(sf)).join("")));
      });
      if (h1.length !== 1 || h1[0] !== value) return null;
    } else {
      const graph = properties.find((p) => name(p.name) === "openGraph")?.initializer;
      if (!graph || !ts.isObjectLiteralExpression(graph) || graph.properties.some((p) => !ts.isPropertyAssignment(p) || name(p.name) === null)) return null;
      const descriptions = graph.properties.filter((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && name(p.name) === "description");
      if (descriptions.length !== 1 || !ts.isStringLiteral(descriptions[0].initializer)) return null;
      value = descriptions[0].initializer.text;
      if (value.length < 50 || value.length > 320 || /[<>\u0000-\u001f]/.test(value)) return null;
    }
    if (object) edits.push({ start: object.getStart(sf) + 1, end: object.getStart(sf) + 1, value: `\n  ${key}: ${JSON.stringify(value)},` });
    else edits.push({ start: 0, end: 0, value: `export const metadata = { ${key}: ${JSON.stringify(value)} };\n` });
  }
  return edits.sort((a, b) => b.start - a.start).reduce((out, edit) => out.slice(0, edit.start) + edit.value + out.slice(edit.end), source);
}

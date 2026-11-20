import ts from "typescript";
import { Parser } from "htmlparser2";
const source = (text: string) =>
  ts.createSourceFile(
    "page.tsx",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
const literal = (node: ts.Node | undefined) =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;
const invalid = (file: ts.SourceFile) =>
  (file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] })
    .parseDiagnostics.length > 0;
function bindingNames(node: ts.Node, out = new Set<string>()) {
  if (
    ts.isParameter(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isBindingElement(node)
  ) {
    const collect = (name: ts.BindingName) => {
      if (ts.isIdentifier(name)) out.add(name.text);
      else
        for (const part of name.elements)
          if (ts.isBindingElement(part)) collect(part.name);
    };
    collect(node.name);
  }
  if (
    (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
    node.name
  )
    out.add(node.name.text);
  ts.forEachChild(node, (child) => {
    bindingNames(child, out);
  });
  return out;
}
function destination(raw: string, target: string, domain: string) {
  try {
    const u = new URL(raw, `https://${domain}`),
      t = new URL(target);
    return (
      u.protocol === "https:" &&
      u.hostname === domain &&
      !u.search &&
      !u.hash &&
      u.pathname === t.pathname
    );
  } catch {
    return false;
  }
}

/** Only unconditional JSX returned by a dedicated default component, with a or imported Next Link. */
export function hasReturnedPageLink(
  text: string,
  target: string,
  domain: string,
) {
  const file = source(text);
  if (invalid(file)) return false;
  const imports = new Set<string>();
  for (const statement of file.statements)
    if (
      ts.isImportDeclaration(statement) &&
      literal(statement.moduleSpecifier) === "next/link" &&
      statement.importClause?.name
    )
      imports.add(statement.importClause.name.text);
  const defaults = file.statements.filter(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
  );
  if (
    defaults.length !== 1 ||
    !ts.isFunctionDeclaration(defaults[0]) ||
    !defaults[0].body
  )
    return false;
  const fn = defaults[0],
    bindings = bindingNames(fn);
  for (const alias of imports) if (bindings.has(alias)) return false;
  let found = false;
  const walk = (node: ts.Node) => {
    if (ts.isParenthesizedExpression(node)) {
      walk(node.expression);
      return;
    }
    if (ts.isJsxFragment(node)) {
      for (const child of node.children) walk(child);
      return;
    }
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(file);
      if (tag !== "a" && !imports.has(tag) && !/^[a-z][a-z0-9-]*$/.test(tag))
        return;
      if (tag === "a" || imports.has(tag)) {
        const attrs = node.openingElement.attributes.properties;
        const href = attrs.filter(
          (attr) =>
            ts.isJsxAttribute(attr) && attr.name.getText(file) === "href",
        );
        if (
          attrs.some(ts.isJsxSpreadAttribute) ||
          href.length !== 1 ||
          !ts.isJsxAttribute(href[0])
        )
          return;
        const value = href[0].initializer;
        const raw =
          value && ts.isJsxExpression(value)
            ? literal(value.expression)
            : literal(value);
        if (
          raw &&
          node.children.some(
            (child) => ts.isJsxText(child) && child.text.trim(),
          ) &&
          destination(raw, target, domain)
        )
          found = true;
      }
      for (const child of node.children) walk(child);
      return;
    }
    // Calls, conditionals, expressions and self-closing/empty links are deliberately not evidence of a visible contextual link.
  };
  for (const statement of fn.body!.statements)
    if (ts.isReturnStatement(statement) && statement.expression)
      walk(statement.expression);
  return found;
}

/** MDX adapter deliberately accepts only a literal HTML anchor outside code/comments/JS expressions. */
export function hasLiteralMdxLink(
  text: string,
  target: string,
  domain: string,
) {
  if (/`|~~~|<!--|\{|\}|^\s*(?:import|export)\b/m.test(text)) return false;
  let found = false;
  new Parser({
    onopentag(name, attrs) {
      if (name === "a" && attrs.href && destination(attrs.href, target, domain))
        found = true;
    },
  }).end(text);
  return found;
}

export const IMMO_LINK_RENDERERS = {
  "src/components/blog-article.tsx":
    "bee2346f825f023e8ff8ff1192beef3d3bf804b9d8f291a7d1787babbf5ddaa6",
  "src/components/inline-links.tsx":
    "27909509817a36555222107e8425fba8b78e157d457cdb4f3b934a1c0f226093",
  "src/components/smart-link.tsx":
    "a052d1b23fa624de536f661bebd2979821d0ed085382bee3ab6baf48976e212a",
  "src/lib/i18n.ts":
    "19f292b05a852b6a55ea404ec1210135da99c0c0fac50703cf32de26c7ab9693",
} as const;
// Adapter attested against bkourouma/immotopia_website_v2@b9995a3. Any renderer change requires a fresh adapter review.
export function postContentIsLocaleAccessor(text: string) {
  const file = source(text);
  if (invalid(file)) return false;
  const declarations: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "postContent"
    )
      declarations.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (declarations.length !== 1) return false;
  const fn = declarations[0].initializer;
  if (
    !fn ||
    !ts.isArrowFunction(fn) ||
    fn.parameters.length !== 2 ||
    !ts.isIdentifier(fn.parameters[0].name) ||
    !ts.isIdentifier(fn.parameters[1].name) ||
    !ts.isElementAccessExpression(fn.body)
  )
    return false;
  return (
    ts.isIdentifier(fn.body.expression) &&
    fn.body.expression.text === fn.parameters[0].name.text &&
    ts.isIdentifier(fn.body.argumentExpression) &&
    fn.body.argumentExpression.text === fn.parameters[1].name.text
  );
}
/** The pinned renderer displays only fr.intro via InlineLinks and fr.productLinks[].href via SmartLink. */
export function hasPinnedImmoBlogLink(
  record: string,
  target: string,
  domain: string,
) {
  const file = source(`const entry=${record}`);
  if (invalid(file)) return false;
  const decl = file.statements[0];
  if (!ts.isVariableStatement(decl)) return false;
  const obj = decl.declarationList.declarations[0].initializer;
  if (!obj || !ts.isObjectLiteralExpression(obj)) return false;
  const property = (o: ts.ObjectLiteralExpression, name: string) => {
    const p = o.properties.find(
      (p) => ts.isPropertyAssignment(p) && p.name.getText(file) === name,
    );
    return p && ts.isPropertyAssignment(p) ? p.initializer : null;
  };
  const fr = property(obj, "fr");
  if (!fr || !ts.isObjectLiteralExpression(fr)) return false;
  const intro = literal(property(fr, "intro") ?? undefined);
  if (intro)
    for (const match of intro.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g))
      if (destination(match[2], target, domain)) return true;
  const links = property(fr, "productLinks");
  if (links && ts.isArrayLiteralExpression(links))
    for (const entry of links.elements)
      if (ts.isObjectLiteralExpression(entry)) {
        const href = literal(property(entry, "href") ?? undefined),
          label = literal(property(entry, "label") ?? undefined);
        if (href && label && destination(href, target, domain)) return true;
      }
  return false;
}

/** No parameters, aliases, nested bindings or client execution can mask the imported Next redirect. */
export function isDedicatedPermanentRedirect(text: string, targetPath: string) {
  const file = source(text);
  if (
    invalid(file) ||
    file.statements.some(
      (node) =>
        ts.isExportDeclaration(node) ||
        (ts.isExpressionStatement(node) &&
          literal(node.expression) === "use client"),
    )
  )
    return false;
  let imported: string | null = null;
  let count = 0;
  for (const statement of file.statements)
    if (
      ts.isImportDeclaration(statement) &&
      literal(statement.moduleSpecifier) === "next/navigation" &&
      statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings)
    )
      for (const element of statement.importClause.namedBindings.elements)
        if (
          (element.propertyName?.text ?? element.name.text) ===
          "permanentRedirect"
        ) {
          count++;
          imported = element.name.text;
        }
  if (count !== 1 || !imported) return false;
  const defaults = file.statements.filter(
    (node) =>
      (ts.isFunctionDeclaration(node) &&
        node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) ||
      ts.isExportAssignment(node),
  );
  if (defaults.length !== 1 || !ts.isFunctionDeclaration(defaults[0]))
    return false;
  const fn = defaults[0];
  if (
    fn.parameters.length ||
    !fn.body ||
    bindingNames(fn).has(imported) ||
    fn.name?.text === imported
  )
    return false;
  const conflicts = file.statements.some(
    (node) =>
      !ts.isImportDeclaration(node) && bindingNames(node).has(imported!),
  );
  if (conflicts) return false;
  if (
    fn.body.statements.length !== 1 ||
    !ts.isExpressionStatement(fn.body.statements[0])
  )
    return false;
  const call = fn.body.statements[0].expression;
  return (
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    call.expression.text === imported &&
    call.arguments.length === 1 &&
    literal(call.arguments[0]) === targetPath
  );
}

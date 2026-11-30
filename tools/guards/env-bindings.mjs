// Read JavaScript and TypeScript syntax without importing the scanned modules.
import { readFileSync } from "node:fs";
import ts from "typescript";

const keys = new Set();

for (const path of JSON.parse(readFileSync(0, "utf8"))) {
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const aliases = new Set(["env"]);
  const bindings = [];
  const accesses = [];
  function collect(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) bindings.push(node);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) accesses.push(node);
    if (ts.isImportDeclaration(node) && ["process", "node:process"].includes(node.moduleSpecifier.text)) {
      for (const spec of node.importClause?.namedBindings?.elements ?? []) {
        if ((spec.propertyName ?? spec.name).text === "env") aliases.add(spec.name.text);
      }
    }
    ts.forEachChild(node, collect);
  }
  collect(file);

  function environment(expr) {
    if (ts.isIdentifier(expr)) return aliases.has(expr.text);
    if (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr) ||
        ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) return environment(expr.expression);
    return ts.isPropertyAccessExpression(expr) && expr.name.text === "env";
  }
  // Follow chains even when a function reads a binding declared later in the file.
  let size;
  do {
    size = aliases.size;
    for (const { name, initializer } of bindings) {
      if (ts.isIdentifier(name) && environment(initializer)) aliases.add(name.text);
      if (ts.isObjectBindingPattern(name)) {
        for (const item of name.elements) {
          if ((item.propertyName ?? item.name).text === "env" && ts.isIdentifier(item.name)) {
            aliases.add(item.name.text);
          }
          if (item.dotDotDotToken && environment(initializer)) aliases.add(item.name.text);
        }
      }
    }
  } while (size !== aliases.size);

  for (const { name, initializer } of bindings) {
    if (!ts.isObjectBindingPattern(name) || !environment(initializer)) continue;
    for (const item of name.elements) {
      if (!item.dotDotDotToken) keys.add((item.propertyName ?? item.name).text);
    }
  }
  for (const access of accesses) {
    if (!environment(access.expression)) continue;
    if (ts.isPropertyAccessExpression(access)) keys.add(access.name.text);
    else if (ts.isStringLiteralLike(access.argumentExpression)) keys.add(access.argumentExpression.text);
  }
}
console.log(JSON.stringify([...keys].filter(key => /^[A-Z][A-Z0-9_]*$/.test(key))));

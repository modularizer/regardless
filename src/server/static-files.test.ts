/** A browser module that is imported but not served, or not exported, breaks its whole page. */
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";
import { staticFiles } from "./static-files.js";

const folder = new URL("../../public/", import.meta.url);
function moduleLinks(file: string) {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, folder), "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const imports: { from: string; names: string[] }[] = [];
  const exports = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const bindings = statement.importClause?.namedBindings;
      const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((item) => (item.propertyName ?? item.name).text) : [];
      imports.push({ from: statement.moduleSpecifier.text.replace("./", ""), names });
    } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) exports.add(item.name.text);
    } else if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isVariableStatement(statement))
        for (const item of statement.declarationList.declarations) if (ts.isIdentifier(item.name)) exports.add(item.name.text);
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) exports.add(statement.name.text);
    }
  }
  return { imports, exports };
}

it("lists each asset once, and only files that exist", () => {
  expect(new Set(staticFiles).size).toBe(staticFiles.length);
  const present = new Set(readdirSync(folder));
  expect(staticFiles.filter((file) => !file.includes("/") && !present.has(file))).toEqual([]);
});
it("serves and exports everything the browser modules import", () => {
  const modules = new Map(staticFiles.filter((file) => file.endsWith(".js")).map((file) => [file, moduleLinks(file)]));
  const broken = [...modules].flatMap(([file, { imports }]) =>
    imports.flatMap(({ from, names }) => {
      const target = modules.get(from);
      if (!target) return [`${file}: ${from} is not served`];
      return names.filter((name) => !target.exports.has(name)).map((name) => `${file}: ${from} does not export ${name}`);
    }),
  );
  expect(broken).toEqual([]);
});

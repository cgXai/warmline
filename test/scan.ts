/** Scans a module's source for anything beyond reading local files: an allow-list of imports, and the names that go around it. */
import ts from "typescript";

/** The modules src may import, with the names allowed from each ("any" when nothing in it reads or writes the disk or the network). */
const ALLOWED: Readonly<Record<string, readonly string[] | "any">> = {
  "node:fs": ["createReadStream"],
  "node:fs/promises": ["readFile", "readdir", "stat"],
  "node:os": ["homedir"],
  "node:path": "any",
  "node:util": ["parseArgs"],
};

/** The names that reach the network, load a module or run code without an import, and the options that could open a file for writing. */
const REFUSED = ["fetch", "WebSocket", "EventSource", "XMLHttpRequest", "require", "eval", "Function", "globalThis", "global", "getBuiltinModule", "binding", "dlopen", "flags", "flag"];

/** What one import or re-export declaration takes that is not allowed. */
function refusedFrom(node: ts.ImportDeclaration | ts.ExportDeclaration): string[] {
  if (node.moduleSpecifier === undefined || !ts.isStringLiteral(node.moduleSpecifier)) return [];
  const name = node.moduleSpecifier.text;
  if (name.startsWith("./") || name.startsWith("../")) return [];
  const allowed = ALLOWED[name];
  if (allowed === undefined) return [`imports ${name}`];
  if (allowed === "any") return [];
  const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
  const isDefault = ts.isImportDeclaration(node) && node.importClause?.name !== undefined;
  if (isDefault || named === undefined || !("elements" in named)) return [`imports all of ${name}`];
  return [...named.elements].map((element) => (element.propertyName ?? element.name).text).filter((taken) => !allowed.includes(taken)).map((taken) => `imports ${taken} from ${name}`);
}

/** Everything in a module's source that is not reading local files. */
export function violations(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) found.push(...refusedFrom(node));
    else if (node.kind === ts.SyntaxKind.ImportKeyword) found.push("imports at run time");
    else if (ts.isIdentifier(node) && REFUSED.includes(node.text)) found.push(`names ${node.text}`);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("module.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

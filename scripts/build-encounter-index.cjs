// Build a compact, read-only index from a locally downloaded public game bundle.
// Usage: node scripts/build-encounter-index.cjs /path/to/app.<hash>.js <build-id> [/path/to/lang-zh-Hans.js]
const fs = require("node:fs");
const ts = require("typescript");
const source = fs.readFileSync(process.argv[2], "utf8");
const build = process.argv[3];
const translations = new Map();
if (process.argv[4]) {
  const zh = fs.readFileSync(process.argv[4], "utf8");
  for (const match of zh.matchAll(/("(?:\\.|[^"\\])*"):("(?:\\.|[^"\\])*")/g)) {
    try { translations.set(JSON.parse(match[1]), JSON.parse(match[2])); } catch {}
  }
}
if (!build || !/^[a-f0-9]+$/.test(build)) throw Error("Supply the client build ID");
const tree = ts.createSourceFile("bundle.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const assignments = {};
const encounterAdditions = [];
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(tree) === "Object.assign" &&
      node.arguments[0]?.getText(tree) === "a.ENCOUNTERS" &&
      ts.isObjectLiteralExpression(node.arguments[1])) encounterAdditions.push(node.arguments[1]);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) && node.left.expression.getText(tree) === "a" &&
      ["ENCOUNTERS", "STORY", "CONFIG", "HABITATS"].includes(node.left.name.text) &&
      ts.isObjectLiteralExpression(node.right)) assignments[node.left.name.text] = node.right;
  ts.forEachChild(node, visit);
}
visit(tree);
function field(node, key) {
  return node?.properties?.find(p => p.name && (p.name.text ?? p.name.getText(tree)) === key)?.initializer;
}
function literal(node) {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node)) {
    const v = literal(node.operand);
    if (node.operator === ts.SyntaxKind.ExclamationToken) return !v;
    if (node.operator === ts.SyntaxKind.MinusToken) return -v;
    if (node.operator === ts.SyntaxKind.PlusToken) return +v;
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(node.properties.map(p => {
      if (!ts.isPropertyAssignment(p)) throw Error("Nonliteral property");
      return [p.name.text ?? p.name.getText(tree), literal(p.initializer)];
    }));
  }
  throw Error("Unsupported expression: " + node.getText(tree).slice(0, 80));
}
function pick(node, keys) {
  const result = {};
  for (const key of keys) {
    const value = field(node, key);
    if (value) result[key] = literal(value);
  }
  return result;
}
const chaptersNode = field(assignments.STORY, "CHAPTERS");
const chapters = chaptersNode.elements.map((chapter, index) => ({
  index, ...pick(chapter, ["name", "day", "reg", "league", "opens", "weather"]),
  label: translations.get(literal(field(chapter, "name"))) || null,
  steps: (field(chapter, "steps")?.elements || []).map(step => ({
    ...pick(step, ["kind", "name", "bg", "areas", "wild", "indoor", "climate", "habitat"]),
    label: translations.get(literal(field(step, "name"))) || null
  }))
}));
const types = {};
for (const match of source.matchAll(/\{id:(\d+),name:/g)) {
  const end = source.indexOf("types:[", match.index);
  if (end < 0 || end - match.index > 350) continue;
  const text = source.slice(end + 6, source.indexOf("]", end) + 1);
  try {
    const value = JSON.parse(text);
    if (Number(match[1]) <= 1025 && value.every(t => typeof t === "string")) types[match[1]] = value;
  } catch {}
}
const data = { types,
  build, chapters,
  encounters: Object.assign(literal(assignments.ENCOUNTERS), ...encounterAdditions.map(literal)),
  habitats: literal(assignments.HABITATS),
  rare: literal(field(assignments.STORY, "RARE_WILD")),
  ...pick(assignments.CONFIG, ["TIME_WEIGHTS", "CONDITIONAL_WILD", "WEATHER", "BUFF_BERRIES"])
};
fs.writeFileSync("extension/encounter-index.js",
  "// Generated from public game definitions by scripts/build-encounter-index.cjs.\n" +
  "globalThis.PokeCatchEncounterIndex = " + JSON.stringify(data) + ";\n");
console.log("Indexed", chapters.length, "chapters and", Object.keys(data.encounters).length, "areas.");

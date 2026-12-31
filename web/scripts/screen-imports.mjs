// Run from web/. Compare resolved local modules, not import spellings.
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const product = file => !/(^|\/)(test|__tests__|__mocks__)\/|\.(test|spec|d)\.[cm]?[jt]sx?$/.test(file);
const screen = file => file.startsWith('screens/');
const shared = file => /^(lib|ui|nav|i18n|camp|card)\//.test(file);

export function imports(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const result = [];
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
    else if (ts.isExternalModuleReference(node)) spec = node.expression;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) spec = node.arguments[0];
    if (spec && ts.isStringLiteralLike(spec)) result.push(spec.text);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return result;
}

export function graph(root = process.cwd()) {
  const local = file => relative(resolve(root, 'src'), file).replaceAll('\\', '/');
  const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile);
  if (config.error) throw Error('Cannot read tsconfig.json');
  const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  if (errors.length) throw Error(ts.flattenDiagnosticMessageText(errors[0].messageText, '\n'));
  const cache = ts.createModuleResolutionCache(root, s => s, options);
  const edges = {};
  let screens = 0;
  for (const file of fileNames) {
    const from = local(file);
    if (!product(from) || !(screen(from) || shared(from))) continue;
    if (screen(from)) screens++;
    const targets = new Set();
    for (const spec of imports(file, readFileSync(file, 'utf8'))) {
      const mod = ts.resolveModuleName(spec, file, options, ts.sys, cache).resolvedModule;
      if (!mod) continue; // tsc reports unresolved imports
      const to = local(mod.resolvedFileName);
      if (screen(to) && product(to) && from !== to) targets.add(to);
    }
    if (targets.size) edges[from] = [...targets].sort();
  }
  return { screens, edges };
}

export function added(actual, baseline) {
  return Object.entries(actual).flatMap(([from, targets]) =>
    targets.filter(to => !baseline[from]?.includes(to)).map(to => from + ' -> ' + to));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { screens, edges } = graph();
  if (process.argv.includes('--map')) {
    console.log(JSON.stringify(edges, null, 2));
  } else {
    const baseline = JSON.parse(readFileSync(new URL('./screen-imports.json', import.meta.url), 'utf8'));
    const violations = added(edges, baseline);
    console.log(screens + ' screen modules, ' + Object.values(edges).flat().length + ' direct dependencies on screens');
    if (violations.length) {
      console.error('New screen dependencies. Use a shared module or document the composition in review.\n' + violations.join('\n'));
      process.exitCode = 1;
    }
    const stale = added(baseline, edges);
    if (stale.length) console.warn('Remove obsolete entries from screen-imports.json:\n' + stale.join('\n'));
  }
}

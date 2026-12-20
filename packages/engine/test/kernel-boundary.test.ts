// Decisions 64 and 94: the kernel knows no country, and the country module owns its plan fields. No kernel file
// imports a country module's code; the only way in is the static registry (modules/index.ts). Levers and the example
// households may import the module's published entry (modules/us/index.js) and nothing else in its folder; the
// estimators and the app reach it through the engine package. Nothing outside the module's folder reads a field the
// module owns, in the plan's earlier shape or under modules.us: they ask the module's accessors. Decision 97: the tax
// package imports only the tax tables and its own files.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const KERNEL = readdirSync(SRC).filter((f) => f.endsWith('.ts') && f !== 'index.ts');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : /\.tsx?$/.test(e.name) ? [`${dir}${e.name}`] : []));
}
const rel = (f: string) => f.slice(REPO.length);

/** The module's published entry, as a lever or an example household may import it. */
const PUBLISHED = /(^|\/)modules\/us\/index\.js$/;
const MODULE_ADJACENT = [...walk(`${SRC}levers/`), ...walk(`${SRC}examples/`)];
const OUTSIDE_ENGINE = [...walk(`${REPO}packages/estimators/src/`), ...walk(`${REPO}apps/web/src/`)];
const TAX_SRC = `${REPO}packages/tax/src/`;
const TAX = walk(TAX_SRC);

// The scan reads the syntax tree, so a line break, a comment, a quote style or a bracket changes nothing. It sees
// names, not types: a read is judged by the field's name and the name of what it is read from. What it cannot see:
// a path built at run time by joining strings ('modules' + '.us'), and a field read through another name for its
// holder (const h = plan.healthcare; h.segments). The plan's type no longer has these fields, so the typecheck gate
// refuses the second on a typed plan.

/** Things that also have a `socialInsurance` and are not a person in the plan: a projection year's income by source,
 *  the pack resolver's rules for the kind, and a pack or a pack's rules themselves. */
const NOT_A_PERSON = new Set(['incomeBySource', 'resolver', 'rules', 'pack', 'packs']);

/** A node with any parentheses around it removed: `(('us'))` gives `'us'`. */
function bare(e: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The name a read is made from: `plan.household` gives "household", `people[0]!` gives "people", `f(x)` gives "f". */
function holder(e: ts.Node | undefined): string | null {
  if (!e) return null;
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e) || ts.isAwaitExpression(e) || ts.isCallExpression(e)) return holder(e.expression);
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e)) {
    const key = bare(e.argumentExpression);
    return ts.isStringLiteralLike(key) ? key.text : holder(e.expression);
  }
  if (ts.isIndexedAccessTypeNode(e)) return ts.isLiteralTypeNode(e.indexType) && ts.isStringLiteralLike(e.indexType.literal) ? e.indexType.literal.text : holder(e.objectType);
  if (ts.isTypeReferenceNode(e)) return ts.isIdentifier(e.typeName) ? e.typeName.text : e.typeName.right.text;
  return null;
}

/** What moved field reading `name` from `from` is, or null. */
function movedField(from: string | null, name: string): string | null {
  if (name === 'penaltyExempt') return 'an account\'s penaltyExempt';
  if (name === 'filingStatus' && from === 'household') return 'household.filingStatus';
  if (name === 'socialInsurance' && !(from !== null && NOT_A_PERSON.has(from))) return 'a person\'s socialInsurance';
  if ((name === 'segments' || name === 'assumeEnhancedCreditsExtended') && from === 'healthcare') return 'the healthcare section';
  if (name === 'us' && from === 'modules') return 'modules.us by its literal path';
  return null;
}

/** A path to a moved field written out in one string: a card's path, a label's key. */
const PATH_TEXT: { what: string; pattern: RegExp }[] = [
  { what: 'an account\'s penaltyExempt', pattern: /[\w\]]\.penaltyExempt\b/ },
  { what: 'household.filingStatus', pattern: /\bhousehold\.filingStatus\b/ },
  { what: 'a person\'s socialInsurance', pattern: /(\]|\bpeople\.\d+)\.socialInsurance\b/ },
  { what: 'the healthcare section', pattern: /\bhealthcare\.(segments|assumeEnhancedCreditsExtended)\b/ },
  { what: 'modules.us by its literal path', pattern: /\bmodules(\.us\b|\[['"]?us['"]?\])/ },
];

/** What a destructuring pattern takes its fields from. */
/** A key's name: an identifier, a string, or a computed key that is a plain string (`['us']`). A key computed at run
 *  time has no name to judge. */
function keyText(key: ts.Node): string | null {
  if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) return key.text;
  if (ts.isComputedPropertyName(key)) {
    const e = bare(key.expression);
    if (ts.isStringLiteralLike(e)) return e.text;
  }
  return null;
}

function patternSource(pattern: ts.Node): string | null {
  const parent = pattern.parent;
  if (ts.isBindingElement(parent)) {
    if (ts.isArrayBindingPattern(parent.parent)) return patternSource(parent.parent);
    const key = parent.propertyName ?? parent.name;
    return keyText(key);
  }
  if (ts.isVariableDeclaration(parent)) {
    if (parent.initializer) return holder(parent.initializer);
    const loop = parent.parent.parent;
    return ts.isForOfStatement(loop) ? holder(loop.expression) : null;
  }
  if (ts.isParameter(parent)) return holder(parent.type);
  return null;
}

interface Scan {
  /** Every module specifier: import, export from, side-effect import, import(), require and the import type. */
  imports: string[];
  reads: { line: number; what: string }[];
}

function scan(text: string, fileName = 'file.ts'): Scan {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Scan = { imports: [], reads: [] };
  const read = (node: ts.Node, what: string | null) => {
    if (what) out.reads.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, what });
  };
  // A specifier that is not a plain string after parentheses and type assertions are removed cannot be checked, so it
  // is recorded as such and an allow-list refuses it (`import('../x' as string)`, `import('../' + 'x')`).
  const specifier = (e: ts.Node | undefined) => {
    let s = e;
    while (s && (ts.isParenthesizedExpression(s) || ts.isAsExpression(s) || ts.isSatisfiesExpression(s) || ts.isTypeAssertionExpression(s) || ts.isNonNullExpression(s))) s = s.expression;
    if (s && ts.isStringLiteralLike(s)) out.imports.push(s.text);
    else if (s) out.imports.push(`<not a plain string: ${s.getText(sf)}>`);
  };
  // An assignment pattern (`({ a: { b: x } } = y)`) to any depth: each key is judged by the name of what it is read
  // from, which for a nested pattern is the key it sits under; an array pattern passes its source through.
  const assigned = (target: ts.Expression, source: string | null): void => {
    if (ts.isParenthesizedExpression(target)) return assigned(target.expression, source);
    if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) return assigned(target.left, source); // `= fallback`
    if (ts.isArrayLiteralExpression(target)) return target.elements.forEach((e) => assigned(ts.isSpreadElement(e) ? e.expression : e, source));
    if (!ts.isObjectLiteralExpression(target)) return;
    for (const p of target.properties) {
      const name = p.name ? keyText(p.name) : null;
      if (name === null) continue;
      read(p, movedField(source, name));
      if (ts.isPropertyAssignment(p)) assigned(p.initializer, name);
    }
  };
  const visit = (node: ts.Node): void => {
    const key = ts.isElementAccessExpression(node) ? bare(node.argumentExpression) : null;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) specifier(node.moduleReference.expression);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) specifier(node.arguments[0]);
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier(node.argument.literal);
    else if (ts.isPropertyAccessExpression(node)) read(node.name, movedField(holder(node.expression), node.name.text));
    else if (ts.isElementAccessExpression(node) && key && ts.isStringLiteralLike(key)) read(key, movedField(holder(node.expression), key.text));
    else if (ts.isIndexedAccessTypeNode(node) && ts.isLiteralTypeNode(node.indexType) && ts.isStringLiteralLike(node.indexType.literal)) read(node.indexType, movedField(holder(node.objectType), node.indexType.literal.text));
    else if (ts.isObjectBindingPattern(node)) {
      for (const el of node.elements) {
        const key = el.propertyName ?? el.name;
        const name = keyText(key);
        if (name !== null) read(el, movedField(patternSource(node), name));
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = ts.isParenthesizedExpression(node.left) ? node.left.expression : node.left;
      assigned(left, holder(node.right));
    } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      // `for ({ a: x } of list)`: the loop's left side is an assignment pattern, read from the loop's right side.
      assigned(node.initializer, holder(node.expression));
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
      for (const p of PATH_TEXT) if (p.pattern.test(node.text)) read(node, p.what);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}
const importsOf = (file: string) => scan(readFileSync(file, 'utf8'), file).imports;

describe('kernel boundary (Decisions 64 and 94)', () => {
  it('lists the files it checks', () => {
    expect(KERNEL).toContain('projection.ts');
    expect(KERNEL).toContain('country.ts');
    expect(MODULE_ADJACENT.map(rel)).toContain('packages/engine/src/levers/index.ts');
    expect(MODULE_ADJACENT.map(rel)).toContain('packages/engine/src/examples/households.ts');
    expect(OUTSIDE_ENGINE.map(rel)).toContain('packages/estimators/src/healthcare-costs.ts');
    expect(OUTSIDE_ENGINE.map(rel)).toContain('apps/web/src/worker/engine-api.ts');
  });

  it('no kernel file imports country module code other than the registry', () => {
    const bad = KERNEL.flatMap((file) =>
      importsOf(SRC + file)
        .filter((p) => p.startsWith('./modules/') && p !== './modules/index.js')
        .map((p) => `${file} imports ${p}`),
    );
    expect(bad).toEqual([]);
  });

  it('levers and example households import the module only through its published entry', () => {
    const bad = MODULE_ADJACENT.flatMap((file) =>
      importsOf(file)
        .filter((p) => /(^|\/)modules\/us(\/|$)/.test(p) && !PUBLISHED.test(p))
        .map((p) => `${rel(file)} imports ${p}`),
    );
    expect(bad).toEqual([]);
  });

  it('the estimators and the app import nothing from inside the engine package', () => {
    const bad = OUTSIDE_ENGINE.flatMap((file) =>
      importsOf(file)
        .filter((p) => /modules\/us|engine\/src/.test(p))
        .map((p) => `${rel(file)} imports ${p}`),
    );
    expect(bad).toEqual([]);
  });

  it('nothing outside the module reads a field the module owns', () => {
    const files = [...KERNEL.map((f) => SRC + f), ...MODULE_ADJACENT, ...OUTSIDE_ENGINE];
    const bad = files.flatMap((file) => scan(readFileSync(file, 'utf8'), file).reads.map((r) => `${rel(file)}:${r.line} reads ${r.what}`));
    expect(bad).toEqual([]);
  });

  it('the scanner catches the reads it is for and passes the kernel\'s own names', () => {
    const hit = (text: string) => scan(text).reads.length > 0;
    for (const text of ['plan.household.filingStatus', "type F = Plan['household']['filingStatus'];", 'p.socialInsurance?.claimAge', 'if (p.socialInsurance) x()', 'const s = `household.people[0].socialInsurance.claimAge`;', 'a.penaltyExempt === true', "const s = 'accounts[1].penaltyExempt';", 'plan.healthcare.segments', "const s = 'healthcare.segments[0].tier';", 'plan.modules.us', "plan.modules['us']", "const s = 'modules.us.coverage.segments';", 'const s = `modules.us.benefits[${i}]`;'])
      expect(hit(text), text).toBe(true);
    for (const text of ['y.incomeBySource.socialInsurance / y.deflator', 'resolver.socialInsurance(home)', 'packs[id]!.socialInsurance', 'row.filingStatus', 'toToday(y.healthcare, d)', "const o = { socialInsurance: 'Social Security' };", "const f = { path: 'penaltyExempt', kind: 'boolean' };", 'plan.modules[m.id]', 'usPlan(plan).coverage.segments', 'const { segments } = usPlan(plan).coverage;'])
      expect(hit(text), text).toBe(false);
  });
});

/** What a file under packages/tax/src/ may import: the tax tables, or a relative path that stays inside that folder. */
function taxImportAllowed(file: string, specifier: string): boolean {
  if (specifier === '@planner/packs') return true;
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return false;
  return resolve(dirname(file), specifier).startsWith(TAX_SRC);
}
const taxImportsRefused = (file: string, text: string) => scan(text, file).imports.filter((p) => !taxImportAllowed(file, p)).map((p) => `${rel(file)} imports ${p}`);

describe('the tax package boundary (Decision 97)', () => {
  it('lists the files it checks', () => {
    expect(TAX.map(rel)).toContain('packages/tax/src/tax.ts');
    expect(TAX.map(rel)).toContain('packages/tax/src/index.ts');
  });

  it('every file under packages/tax/src imports only @planner/packs and its own files', () => {
    expect(TAX.flatMap((file) => taxImportsRefused(file, readFileSync(file, 'utf8')))).toEqual([]);
  });

  it('refuses the engine, a path out of the folder and any other package, and passes the tables and its own files', () => {
    const file = `${TAX_SRC}tax.ts`;
    for (const text of ["import { compound } from '../../engine/src/inflation.js';", "import type { TaxDetail } from '@planner/engine';", "import { x } from '@planner/estimators';", "import { readFileSync } from 'node:fs';", "import { x } from '../test/helpers.js';", "const m = import('../../engine/src/index.js');", "const m = import('../../engine/src/index.js' as string);", "const m = import('../../engine/' +\n  'src/index.js');", "const m = import(<string>'../../engine/src/index.js');"])
      expect(taxImportsRefused(file, text), text).toHaveLength(1);
    for (const text of ["import type { TaxYear } from '@planner/packs';", "export * from './tax.js';", "import { x } from './sub/../tax.js';"])
      expect(taxImportsRefused(file, text), text).toEqual([]);
    expect(taxImportsRefused(file, "import type { TaxDetail } from '@planner/engine';")).toEqual(['packages/tax/src/tax.ts imports @planner/engine']);
  });
});

// The shapes a line-by-line pattern misses; the scanner is tested on them directly.
const IMPORT_SHAPES = [
  'import { x } from "../../modules/us/healthcare.js";',
  "import { x } from\n  '../../modules/us/healthcare.js';",
  "import /* why */ '../../modules/us/healthcare.js';",
  "const x = import('../../modules/us/healthcare.js');",
  "const x = await import(\n  '../../modules/us/healthcare.js'\n);",
  "export { x } from '../../modules/us/healthcare.js';",
  "export * from '../../modules/us/healthcare.js';",
  "import type { X } from '../../modules/us/healthcare.js';",
  "type X = import('../../modules/us/healthcare.js').X;",
  "import x = require('../../modules/us/healthcare.js');",
  "const m = import(('../../modules/us/healthcare.js'));",
];
const READ_SHAPES = [
  'plan.modules\n  .us',
  'plan.modules /* why */ .us',
  "plan['modules']['us']",
  'const { us } = plan.modules;',
  "const { ['us']: section } = plan.modules;",
  'const { [`us`]: section } = plan.modules;',
  "({ ['us']: section } = plan.modules);",
  'let section; ({ modules: { us: section } } = plan);',
  'let s; ({ modules: { us: s = fallback } = {} } = plan);',
  'let f; ({ household: { filingStatus: f } } = plan);',
  'let e; ({ accounts: [{ penaltyExempt: e }] } = plan);',
  'let t; ({ a: { modules: { us: { coverage: t } } } } = { a: plan });',
  "const { ['filingStatus']: f } = plan.household;",
  "const { modules: { ['us']: section } } = plan;",
  'const { modules: { us } } = plan;',
  'plan.household /* why */ .filingStatus',
  'plan.household\n  ?.filingStatus',
  "plan.household['filingStatus']",
  'const { filingStatus } = plan.household;',
  'const { household: { filingStatus: f } } = plan;',
  'plan.healthcare\n  .segments',
  "plan.healthcare['assumeEnhancedCreditsExtended']",
  'const { segments } = plan.healthcare;',
  "account['penaltyExempt']",
  'account\n  .penaltyExempt',
  'const { penaltyExempt } = account;',
  'for (const { penaltyExempt: e } of plan.accounts) use(e);',
  "person['socialInsurance']",
  'person\n  .socialInsurance',
  'const { socialInsurance } = plan.household.people[0]!;',
  'const [{ socialInsurance: si }] = plan.household.people;',
  'function f({ socialInsurance }: Person) {}',
  '({ filingStatus } = plan.household);',
  'let section; for ({ modules: { us: section } } of plans) { use(section); }',
  "const section = plan.modules[('us')];",
  "const { [('us')]: s } = plan.modules;",
  "const s = plan[('modules')].us;",
];

describe('the boundary scanner on shapes a line pattern misses', () => {
  it('finds the specifier of every kind of import', () => {
    for (const text of IMPORT_SHAPES) expect(scan(text).imports, text).toEqual(['../../modules/us/healthcare.js']);
  });
  it('finds every kind of read of a moved field', () => {
    for (const text of READ_SHAPES) expect(scan(text).reads.length, text).toBeGreaterThan(0);
  });
});

describe('error order across the module boundary', () => {
  it('a plan with no cash account and a bad claim age reports the account first, as before the move', async () => {
    const { runProjection, usPlan } = await import('../src/index.js');
    const { fixtureHousehold } = await import('./fixtures/household.js');
    const { fixturePacks } = await import('./fixtures/packs.js');
    const plan = fixtureHousehold();
    plan.accounts = [];
    usPlan(plan).benefits[0]!.claimAge = 1;
    expect(() => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 })).toThrow(/cash account is required/);
  });
});

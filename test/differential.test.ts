// Compares the rule with the real worklets Babel plugin on every test input. The plugin isn't a dev
// dependency because its peer dependencies include react-native. CI installs it with Babel 7 and
// runs this with DIFFERENTIAL=required: a fixed version on pull requests, the newest release
// weekly. Without the plugin the test skips itself; CONTRIBUTING.md has the install command.
//
// The oracle reads Babel's output without running it. Which names each worklet captures comes
// straight from the plugin: each worklet becomes `factory([captured...])`. Whether a capture is
// unsafe is the oracle's own judgement: the captured binding is set after that call (imports and
// hoisted functions never are). A use above a worklet is unsafe when module-level code reads a
// binding the plugin turned into `const name = factory(...)` before that line. What both sides
// share is the idea of code that runs at load: not inside a function, and not in a non-static class
// field. It compares the sets of names reported, not which worklet reported them or where.
//
// So the oracle is a heuristic too, and it's known to be wrong in these cases, where the rule is
// right (checked by running the output); none of them is in cases.ts:
// - `var f` and `function f` below a worklet in a script: it sees a `var`, not the hoisted function.
// - a static field's worklet reading its own class: the class name is already set inside the body.
// - a worklet in a TypeScript namespace: the namespace becomes a function, which it doesn't count
//   as running at load, though it's called right away.
// It can't judge a capture of a name that has no binding once types are stripped, such as a Flow
// type alias used inside a worklet, and it skips inputs with JSX.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { Linter, type RuleTester } from 'eslint';
import plugin from '../src/index.ts';
import { GESTURE_CALLBACKS, GESTURE_OBJECTS, WORKLET_ARGUMENTS } from '../src/rule.ts';
import { autoCases, flowCases, flowParser, jsCases, tsCases } from './cases.ts';

interface BabelNode {
  type: string;
  start: number;
  end: number;
}
interface BabelPath {
  node: BabelNode;
  parentPath: BabelPath | null;
  scope: { getBinding(name: string): BabelBinding | undefined };
  getFunctionParent(): BabelPath | null;
}
interface BabelBinding {
  kind: string;
  path: BabelPath;
  referencePaths: BabelPath[];
}
interface Babel {
  transformSync(code: string, options: object): { code: string } | null;
  parseSync(code: string, options: object): BabelNode | null;
  traverse(
    ast: BabelNode,
    visitors: { CallExpression?(path: BabelPath): void; Identifier?(path: BabelPath): void },
  ): void;
}

const require = createRequire(import.meta.url);
function load(): { babel: Babel; workletsPlugin: string } | undefined {
  try {
    return {
      babel: require('@babel/core') as Babel,
      workletsPlugin: require.resolve('react-native-worklets/plugin'),
    };
  } catch {
    if (process.env.DIFFERENTIAL === 'required') throw new Error('react-native-worklets or @babel/core is missing');
    return undefined;
  }
}
const loaded = load();

/** Runs while the module loads: no function around it, and not in a non-static class field. */
function runsAtLoad(path: BabelPath): boolean {
  if (path.getFunctionParent()) return false;
  for (let p = path.parentPath; p; p = p.parentPath) {
    if (p.node.type === 'ClassProperty' && !(p.node as { static?: boolean }).static) return false;
  }
  return true;
}

function factoryOf(node: BabelNode): { captured: string[] } | undefined {
  const call = node as { callee?: { type: string; id?: { name: string } | null }; arguments?: BabelNode[] };
  if (call.callee?.type !== 'FunctionExpression' || !call.callee.id?.name.endsWith('Factory')) return undefined;
  const pack = call.arguments?.[0] as { type: string; elements: { type: string; name: string }[] } | undefined;
  const captured = pack?.type === 'ArrayExpression' ? pack.elements.map((e) => e.name) : [];
  return { captured };
}

function isTypeScript(test: RuleTester.ValidTestCase): boolean {
  const parser = (test.languageOptions as { parser?: unknown } | undefined)?.parser;
  return parser !== undefined && parser !== flowParser;
}

function babelTruth(babel: Babel, workletsPlugin: string, test: RuleTester.ValidTestCase) {
  const options = test.languageOptions as { parser?: unknown; sourceType?: string } | undefined;
  const isTs = isTypeScript(test);
  const sourceType = options?.sourceType === 'module' || options?.sourceType === undefined ? 'module' : 'script';
  // The plugin compiles each worklet's code again with its own presets, so it needs the Flow
  // preset too; without it a Flow annotation inside a worklet fails the build.
  const flowPreset = options?.parser === flowParser ? [require.resolve('@babel/preset-flow')] : [];
  const output = babel.transformSync(test.code, {
    filename: isTs ? '/app/case.ts' : '/app/case.js',
    babelrc: false,
    configFile: false,
    cwd: '/app',
    sourceType,
    presets: isTs ? [[require.resolve('@babel/preset-typescript'), { allowDeclareFields: true }]] : flowPreset,
    plugins: [[workletsPlugin, { omitNativeOnlyData: true, extraPresets: flowPreset }]],
  });
  // Nodes the plugin creates have no source positions, so the output is parsed again.
  const ast = output && babel.parseSync(output.code, { babelrc: false, configFile: false, sourceType });
  assert.ok(ast);

  const captures = new Set<string>();
  const usedAbove = new Set<string>();
  babel.traverse(ast, {
    CallExpression(path) {
      const factory = factoryOf(path.node);
      if (!factory || !runsAtLoad(path)) return;
      for (const name of factory.captured) {
        const binding = path.scope.getBinding(name);
        if (!binding || binding.kind === 'module' || binding.kind === 'hoisted') continue;
        if (binding.path.node.end > path.node.start) captures.add(name);
      }
    },
    Identifier(path) {
      const name = (path.node as { name?: string }).name ?? '';
      const binding = path.scope.getBinding(name);
      if (!binding || binding.kind !== 'const' || !binding.referencePaths.includes(path)) return;
      const init = (binding.path.node as { init?: BabelNode | null }).init;
      if (!init || !factoryOf(init)) return;
      if (path.parentPath?.node.type === 'ExportSpecifier' || !runsAtLoad(path)) return;
      // A factory's argument list is the capture itself, counted above.
      const pack = path.parentPath;
      if (pack?.node.type === 'ArrayExpression' && pack.parentPath && factoryOf(pack.parentPath.node)) return;
      if (path.node.start < binding.path.node.start) usedAbove.add(name);
    },
  });
  return { captures, usedAbove };
}

function ruleReports(test: RuleTester.ValidTestCase) {
  const linter = new Linter();
  const messages = linter.verify(
    test.code,
    [{ files: ['**/*.js', '**/*.ts'], languageOptions: test.languageOptions ?? {} }, plugin.configs.recommended],
    { filename: isTypeScript(test) ? 'case.ts' : 'case.js' },
  );
  const captures = new Set<string>();
  const usedAbove = new Set<string>();
  for (const m of messages) {
    assert.equal(m.ruleId, 'worklet-order/no-capture-before-define', m.message);
    const capture = /captures '(\w+)'/.exec(m.message)?.[1];
    if (capture) captures.add(capture);
    else usedAbove.add(/^'(\w+)'/.exec(m.message)?.[1] ?? m.message);
  }
  return { captures, usedAbove };
}

describe('no-capture-before-define against the Babel plugin', { skip: loaded ? false : 'plugin not installed' }, () => {
  const all = [jsCases, tsCases, flowCases, autoCases].flatMap((cases) => [...cases.valid, ...cases.invalid]);
  for (const test of all) {
    // The plugin parses each worklet's source again without JSX, which a real app's React preset
    // has already compiled away; that's outside what this test sets up.
    const usesJsx = JSON.stringify(test.languageOptions ?? {}).includes('"jsx":true');
    it(test.name ?? test.code, { skip: usesJsx && 'needs a JSX preset' }, () => {
      assert.ok(loaded);
      const truth = babelTruth(loaded.babel, loaded.workletsPlugin, test);
      assert.deepEqual(ruleReports(test), truth);
    });
  }

  // The cases above try a few of the calls; this checks the whole lists against the plugin's.
  it('knows the same calls without a directive as the plugin', () => {
    assert.ok(loaded);
    const bundle = readFileSync(loaded.workletsPlugin, 'utf8');
    const changed =
      'The plugin changed: update the lists in src/rule.ts and add cases, or fix this check if only the bundle did.';
    const args = [...listIn(bundle, 'reanimatedFunctionArgsToWorkletize').matchAll(/\["(\w+)", \[([\d, ]*)\]\]/g)];
    const argsMap = new Map(args.map(([, name = '', positions = '']) => [name, positions.split(',').map(Number)]));
    assert.deepEqual(argsMap, WORKLET_ARGUMENTS, changed);
    assert.deepEqual(strings(listIn(bundle, 'gestureHandlerGestureObjects')), GESTURE_OBJECTS, changed);
    assert.deepEqual(strings(listIn(bundle, 'gestureHandlerBuilderMethods')), GESTURE_CALLBACKS, changed);
  });
});

/** The source of a `new Set([...])` or `new Map([...])` the plugin's bundle assigns to `name`. */
function listIn(bundle: string, name: string): string {
  const list = new RegExp(`${name} = (?:/\\* @__PURE__ \\*/ )?new (?:Set|Map)\\(\\[([\\s\\S]*?)\\]\\);`).exec(bundle);
  assert.ok(
    list?.[1],
    `${name} isn't in the plugin's bundle; compare the lists in src/rule.ts with the plugin by hand.`,
  );
  return list[1];
}

function strings(source: string): Set<string> {
  return new Set([...source.matchAll(/"(\w+)"/g)].map(([, value = '']) => value));
}

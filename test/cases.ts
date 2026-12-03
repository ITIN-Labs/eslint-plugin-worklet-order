// The rule's test inputs, shared by the RuleTester tests and the differential test against the
// real Babel plugin.
import { createRequire } from 'node:module';
import type { Linter, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

export const later = (worklet: string, name: string) => ({ messageId: 'later', data: { worklet, name } });
const self = (worklet: string, name: string) => ({ messageId: 'self', data: { worklet, name } });
const usedAbove = (name: string) => ({ messageId: 'usedAbove', data: { name } });

const commonjs = { sourceType: 'commonjs' } as const;
const script = { sourceType: 'script' } as const;
const jsx = { parserOptions: { ecmaFeatures: { jsx: true } } };

export const jsCases: { valid: RuleTester.ValidTestCase[]; invalid: RuleTester.InvalidTestCase[] } = {
  valid: [
    {
      name: 'a worklet calls a worklet defined above it',
      code: `function b() { 'worklet'; return 1; }\nfunction a() { 'worklet'; return b(); }`,
    },
    {
      name: 'a plain function declared below is hoisted with its value',
      code: `function a() { 'worklet'; return helper(); }\nfunction helper() { return 1; }`,
    },
    {
      name: 'imports are set before any code runs',
      code: `import { spring } from 'lib';\nfunction a() { 'worklet'; return spring; }`,
    },
    {
      name: 'a constant defined above',
      code: `const SPRING = { damping: 10 };\nconst a = () => { 'worklet'; return SPRING; };`,
    },
    {
      name: 'a named worklet calling itself',
      code: `function a(n) { 'worklet'; return n > 0 ? a(n - 1) : 0; }`,
    },
    {
      name: 'a named function expression calling itself',
      code: `const a = function inner(n) { 'worklet'; return n > 0 ? inner(n - 1) : 0; };`,
    },
    {
      name: 'a worklet inside a component is created after the module has loaded',
      code: `function Card() { const style = () => { 'worklet'; return LATER; }; return style; }\nconst LATER = 1;`,
    },
    {
      name: 'a function without the directive',
      code: `function a() { return LATER; }\nconst LATER = 1;`,
    },
    {
      name: "'worklet' after another statement isn't a directive",
      code: `function a() { run(); 'worklet'; return LATER; }\nconst LATER = 1;`,
    },
    {
      name: 'an arrow function with an expression body',
      code: `const a = () => LATER;\nconst LATER = 1;`,
    },
    {
      name: 'a local variable shadows the later one',
      code: `function a() { 'worklet'; const LATER = 2; return LATER; }\nconst LATER = 1;`,
    },
    {
      name: 'a parameter shadows the later one',
      code: `function a(LATER) { 'worklet'; return LATER; }\nconst LATER = 1;`,
    },
    {
      name: 'a worklet method becomes an instance field, created per instance',
      code: `class A { m() { 'worklet'; return LATER; } }\nconst LATER = 1;`,
    },
    {
      name: 'an instance field is created per instance',
      code: `class A { f = () => { 'worklet'; return LATER; }; }\nconst LATER = 1;`,
    },
    {
      name: "a worklet with 'no-worklet-closure' captures nothing",
      code: `function a() { 'worklet'; 'no-worklet-closure'; return LATER; }\nconst LATER = 1;`,
    },
    {
      name: 'configured globals exist before the module runs',
      code: `function a() { 'worklet'; return later; }`,
      languageOptions: { globals: { later: 'readonly' } },
    },
    {
      name: 'an undeclared global',
      code: `function a() { 'worklet'; return performance.now(); }`,
    },
    {
      name: 'JSX names are not captured',
      code: `function a() { 'worklet'; return <Badge />; }\nconst Badge = () => null;`,
      languageOptions: jsx,
    },
    {
      name: 'a script, with the variable defined above',
      code: `var LATER = 1;\nfunction a() { 'worklet'; return LATER; }`,
      languageOptions: script,
    },
    {
      name: 'CommonJS, with the variable defined above',
      code: `const LATER = 1;\nfunction a() { 'worklet'; return LATER; }\nmodule.exports = { a };`,
      languageOptions: commonjs,
    },
    {
      name: 'a worklet file with each function defined before it is used',
      code: `'worklet';\nexport function b() { return 1; }\nexport function a() { return b(); }`,
    },
    {
      name: 'a plain function used above its declaration',
      code: `export const handlers = { onEnd: snap };\nfunction snap() { return 1; }`,
    },
    {
      name: 'an export list above a worklet only links it',
      code: `export { snap };\nfunction snap() { 'worklet'; return 1; }`,
    },
    {
      name: 'a worklet used above it, but only inside a function that runs later',
      code: `export function Card() { return snap(); }\nfunction snap() { 'worklet'; return 1; }`,
    },
    {
      name: 'an assignment target is not captured',
      code: `function a() { 'worklet'; LATER = 2; }\nlet LATER = 1;`,
    },
    {
      name: 'a compound assignment target is not captured',
      code: `function a() { 'worklet'; LATER += 2; }\nlet LATER = 1;`,
    },
    {
      name: 'destructuring assignment targets are not captured',
      code: `function a() { 'worklet'; [X = 0, ...Y] = []; ({ Z } = {}); }\nlet X, Y, Z;`,
    },
  ],
  invalid: [
    {
      name: 'a worklet calls a worklet defined below it',
      code: `function a() { 'worklet'; return b(); }\nfunction b() { 'worklet'; return 1; }`,
      errors: [
        {
          message:
            "Worklet 'a' captures 'b' when it's defined, but 'b' isn't set until further down the file. Move 'b' above the worklet.",
          line: 1,
          column: 34,
        },
      ],
    },
    {
      name: 'a constant defined below',
      code: `const a = () => { 'worklet'; return SPRING; };\nconst SPRING = { damping: 10 };`,
      errors: [later("Worklet 'a'", 'SPRING')],
    },
    {
      name: 'let and var defined below',
      code: `function a() { 'worklet'; return x + y; }\nlet x = 1;\nvar y = 2;`,
      errors: [later("Worklet 'a'", 'x'), later("Worklet 'a'", 'y')],
    },
    {
      name: 'destructured constants defined below',
      code: `function a() { 'worklet'; return x + y; }\nconst { x, y } = { x: 1, y: 2 };`,
      errors: [later("Worklet 'a'", 'x'), later("Worklet 'a'", 'y')],
    },
    {
      name: 'a class defined below',
      code: `function a() { 'worklet'; return new Point(); }\nclass Point {}`,
      errors: [later("Worklet 'a'", 'Point')],
    },
    {
      name: 'an increment reads the variable',
      code: `function a() { 'worklet'; LATER++; }\nlet LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a for-of target is captured',
      code: `function a() { 'worklet'; for (LATER of [1]) {} }\nlet LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a default value in a destructuring target is read',
      code: `function a() { 'worklet'; let x; [x = LATER] = []; return x; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a default parameter is captured too',
      code: `function a(p = LATER) { 'worklet'; return p; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: "'use strict' before 'worklet'",
      code: `function a() { 'use strict'; 'worklet'; return LATER; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'exported worklets',
      code: `export function a() { 'worklet'; return b(); }\nexport function b() { 'worklet'; return 1; }`,
      errors: [later("Worklet 'a'", 'b')],
    },
    {
      name: 'an anonymous default export',
      code: `export default function () { 'worklet'; return LATER; }\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: 'a nested function is captured with the worklet',
      code: `function a() { 'worklet'; const f = () => LATER; return f; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a nested worklet is captured with the outer one',
      code: `function outer() { 'worklet'; return () => { 'worklet'; return LATER; }; }\nconst LATER = 1;`,
      errors: [later("Worklet 'outer'", 'LATER')],
    },
    {
      name: 'one report per captured variable',
      code: `function a() { 'worklet'; return b() + b() + c; }\nfunction b() { 'worklet'; return 1; }\nconst c = 2;`,
      errors: [later("Worklet 'a'", 'b'), later("Worklet 'a'", 'c')],
    },
    {
      name: 'an object method at module level',
      code: `const handlers = { onEnd() { 'worklet'; return LATER; } };\nconst LATER = 1;`,
      errors: [later("Worklet 'onEnd'", 'LATER')],
    },
    {
      name: 'a function passed to a call at module level',
      code: `register(function () { 'worklet'; return LATER; });\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: 'a worklet called immediately',
      code: `(function () { 'worklet'; return LATER; })();\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: 'a generator worklet',
      code: `function* a() { 'worklet'; yield LATER; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'an async worklet',
      code: `const a = async () => { 'worklet'; return LATER; };\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a static field runs when the class is defined',
      code: `class A { static f = () => { 'worklet'; return LATER; }; }\nconst LATER = 1;`,
      errors: [later("Worklet 'f'", 'LATER')],
    },
    {
      name: 'a static block runs when the class is defined',
      code: `class A { static { const w = () => { 'worklet'; return LATER; }; } }\nconst LATER = 1;`,
      errors: [later("Worklet 'w'", 'LATER')],
    },
    {
      name: 'a double-quoted directive',
      code: `function a() { "worklet"; return LATER; }\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'an arrow worklet calling itself through its variable',
      code: `const a = (n) => { 'worklet'; return n > 0 ? a(n - 1) : 0; };`,
      errors: [self("Worklet 'a'", 'a')],
    },
    {
      name: 'a worklet reading the object it is part of',
      code: `const handlers = { onEnd() { 'worklet'; return handlers; } };`,
      errors: [
        {
          message:
            "Worklet 'onEnd' captures 'handlers' while 'handlers' is still being set. Don't refer to 'handlers' inside its own value.",
        },
      ],
    },
    {
      name: 'a script, with var defined below',
      code: `function a() { 'worklet'; return LATER; }\nvar LATER = 1;`,
      languageOptions: script,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'CommonJS, with the variable defined below',
      code: `function a() { 'worklet'; return LATER; }\nconst LATER = 1;\nmodule.exports = { a };`,
      languageOptions: commonjs,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a worklet file makes plain function declarations worklets',
      code: `'worklet';\nexport function a() { return b(); }\nexport function b() { return 1; }`,
      errors: [later("Worklet 'a'", 'b')],
    },
    {
      name: 'a worklet file workletizes arrow functions with expression bodies',
      code: `'worklet';\nexport const a = () => LATER;\nconst LATER = 1;`,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'a worklet file workletizes object methods',
      code: `'worklet';\nexport const handlers = { onEnd() { return LATER; } };\nconst LATER = 1;`,
      errors: [later("Worklet 'onEnd'", 'LATER')],
    },
    {
      name: 'module-level code reads a worklet declared below',
      code: `export const handlers = { onEnd: snap, onCancel: snap };\nfunction snap() { 'worklet'; return 1; }`,
      errors: [
        {
          message:
            "'snap' is a worklet, which the Babel plugin turns into a const that's only set where it's declared, further down the file, so it isn't set yet here. Move 'snap' above this line.",
          line: 1,
          column: 34,
        },
      ],
    },
    {
      name: 'module-level code calls a worklet declared below',
      code: `const X = snap();\nfunction snap() { 'worklet'; return 1; }`,
      errors: [usedAbove('snap')],
    },
    {
      name: 'a static field reads a worklet declared below',
      code: `class A { static onEnd = snap; }\nfunction snap() { 'worklet'; return 1; }`,
      errors: [usedAbove('snap')],
    },
    {
      name: 'a worklet file: module-level code reads a plain function declared below',
      code: `'worklet';\nexport const handlers = { onEnd: snap };\nfunction snap() { return 1; }`,
      errors: [usedAbove('snap')],
    },
  ],
};

const ts = { parser: tseslint.parser };

export const tsCases: { valid: RuleTester.ValidTestCase[]; invalid: RuleTester.InvalidTestCase[] } = {
  valid: [
    {
      name: 'type-only references are not captured',
      code: [
        `function a(): void { 'worklet'; const y: typeof LATER = 1; const z = 1 as Later; const p: Shape | null = null; }`,
        `const LATER = 1;`,
        `type Later = number;`,
        `interface Shape { x: number }`,
      ].join('\n'),
      languageOptions: ts,
    },
    {
      name: 'generic type arguments are not captured',
      code: `function a(): void { 'worklet'; run<typeof LATER>(); }\nconst LATER = 1;`,
      languageOptions: ts,
    },
    {
      name: 'implements names a type',
      code: `function a() { 'worklet'; class K implements Shape { x = 1; } return K; }\ninterface Shape { x: number }`,
      languageOptions: ts,
    },
    {
      name: 'a typed worklet using a constant defined above',
      code: `const SPRING: { damping: number } = { damping: 10 };\nconst a = (): number => { 'worklet'; return SPRING.damping; };`,
      languageOptions: ts,
    },
    {
      name: 'declare const below is erased',
      code: `function a() { 'worklet'; return X; }\ndeclare const X: number;`,
      languageOptions: ts,
    },
    {
      name: 'declare function below is erased',
      code: `function a() { 'worklet'; return f(); }\ndeclare function f(): number;`,
      languageOptions: ts,
    },
    {
      name: 'declare class below is erased',
      code: `function a() { 'worklet'; return new C(); }\ndeclare class C {}`,
      languageOptions: ts,
    },
    {
      name: 'declare enum below is erased',
      code: `function a() { 'worklet'; return E.A; }\ndeclare enum E { A }`,
      languageOptions: ts,
    },
    {
      name: 'declare namespace below is erased',
      code: `function a() { 'worklet'; return N.x; }\ndeclare namespace N { const x: number; }`,
      languageOptions: ts,
    },
    {
      name: 'a worklet used above only in a type',
      code: `type Snap = typeof snap;\nfunction snap() { 'worklet'; return 1; }`,
      languageOptions: ts,
    },
  ],
  invalid: [
    {
      name: 'a value reference wrapped in a type assertion',
      code: `function a(): number { 'worklet'; return LATER as number; }\nconst LATER = 1;`,
      languageOptions: ts,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'an enum defined below',
      code: `function a(): number { 'worklet'; return Mode.Fast; }\nenum Mode { Fast }`,
      languageOptions: ts,
      errors: [later("Worklet 'a'", 'Mode')],
    },
    {
      name: 'a namespace with values defined below',
      code: `function a(): number { 'worklet'; return N.x; }\nnamespace N { export const x = 1; }`,
      languageOptions: ts,
      errors: [later("Worklet 'a'", 'N')],
    },
  ],
};

// Functions the plugin makes worklets without a directive: those passed to its known hooks and
// callbacks, inline or by name, from anywhere in the file.
export const autoCases: { valid: RuleTester.ValidTestCase[]; invalid: RuleTester.InvalidTestCase[] } = {
  valid: [
    {
      name: 'auto: a callback passed inside a component is created when it renders',
      code: `export function Card() { return useAnimatedStyle(() => ({ opacity: LATER })); }\nconst LATER = 1;`,
    },
    {
      name: 'auto: everything a function passed by name uses is above it',
      code: `const O = 1;\nfunction styleFn() { return { opacity: O }; }\nexport function Card() { return useAnimatedStyle(styleFn); }`,
    },
    {
      name: 'auto: a variable assigned again is not followed',
      code: `let style = () => ({ opacity: LATER });\nstyle = () => ({});\nexport function Card() { return useAnimatedStyle(style); }\nconst LATER = 1;`,
    },
    {
      name: 'auto: only the argument positions the plugin knows',
      code: `const t = withTiming(() => LATER, () => LATER);\nconst LATER = 1;`,
    },
    {
      name: 'auto: not in an optional chain',
      code: `api?.runOnUI(() => LATER);\nconst LATER = 1;`,
    },
    {
      name: 'auto: a callback method on something that is not a gesture',
      code: `const b = builder.onEnd(() => LATER);\nconst LATER = 1;`,
    },
    {
      name: 'auto: a function wrapped in a type assertion is not followed',
      code: `function f(): number { return LATER; }\nconst LATER = 1;\nexport function Card() { runOnUI(f as () => number); }`,
      languageOptions: ts,
    },
  ],
  invalid: [
    {
      name: 'auto: a function declaration passed by name to a hook',
      code: `function styleFn() { return { opacity: OPACITY }; }\nconst OPACITY = 0.5;\nexport function Card() { return useAnimatedStyle(styleFn); }`,
      errors: [later("Worklet 'styleFn'", 'OPACITY')],
    },
    {
      name: 'auto: an arrow function passed by name to a hook on an object',
      code: `const derive = () => LATER;\nexport function Card() { return Animated.useDerivedValue(derive); }\nconst LATER = 1;`,
      errors: [later("Worklet 'derive'", 'LATER')],
    },
    {
      name: 'auto: a let that is never assigned again',
      code: `let react = () => LATER;\nexport function Card() { useAnimatedReaction(() => 0, react); }\nconst LATER = 1;`,
      errors: [later("Worklet 'react'", 'LATER')],
    },
    {
      name: 'auto: an inline callback at module level',
      code: `runOnUI(() => LATER)();\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: "auto: withTiming's callback",
      code: `const t = withTiming(1, {}, () => LATER);\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: "auto: a runtime function's second argument",
      code: `scheduleOnRuntime(runtime, () => LATER);\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: 'auto: a gesture callback at module level',
      code: `export const pan = Gesture.Pan().minDistance(4).onEnd(() => LATER);\nconst LATER = 1;`,
      errors: [later('This worklet', 'LATER')],
    },
    {
      name: 'auto: a function passed by name to a gesture callback',
      code: `function onTap() { return LATER; }\nconst LATER = 1;\nexport function Card() { return Gesture.Tap().onStart(onTap); }`,
      errors: [later("Worklet 'onTap'", 'LATER')],
    },
    {
      name: 'auto: a function passed by name loses its hoisting',
      code: `function a() { 'worklet'; return b(); }\nfunction b() { return 1; }\nexport function Card() { runOnUI(b)(); }`,
      errors: [later("Worklet 'a'", 'b')],
    },
    {
      name: 'auto: module-level code reads a function passed by name further down',
      code: `export const handlers = { onEnd: snap };\nfunction snap() { return 1; }\nexport function Card() { return useAnimatedStyle(snap); }`,
      errors: [usedAbove('snap')],
    },
    {
      name: 'auto: an overloaded function passed by name',
      code: `export function f(): number;\nexport function f() { return L; }\nconst L = 1;\nexport function Card() { runOnUI(f); }`,
      languageOptions: ts,
      errors: [later("Worklet 'f'", 'L')],
    },
  ],
};

// hermes-eslint ships no type declarations.
export const flowParser = createRequire(import.meta.url)('hermes-eslint') as Linter.Parser;
const flow = { parser: flowParser };

// Inside a worklet the plugin skips only TypeScript's types, so a name in a Flow annotation there is
// captured like any other.
export const flowCases: { valid: RuleTester.ValidTestCase[]; invalid: RuleTester.InvalidTestCase[] } = {
  valid: [
    {
      name: 'Flow: a worklet used above only in typeof',
      code: `type Snap = typeof snap;\nconst s: typeof snap = () => 1;\nfunction snap() { 'worklet'; return 1; }`,
      languageOptions: flow,
    },
    {
      name: 'Flow: declare statements below are erased',
      code: [
        `function a() { 'worklet'; return f(X, new C()); }`,
        `declare var X: number;`,
        `declare function f(x: number, c: C): number;`,
        `declare class C {}`,
      ].join('\n'),
      languageOptions: flow,
    },
  ],
  invalid: [
    {
      name: 'Flow: typeof in an annotation inside a worklet is captured',
      code: `function a() { 'worklet'; const y: typeof LATER = 1; return y; }\nconst LATER = 1;`,
      languageOptions: flow,
      errors: [later("Worklet 'a'", 'LATER')],
    },
    {
      name: 'Flow: a class used as an annotation inside a worklet is captured',
      code: `function a() { 'worklet'; const p: ?Point = null; return p; }\nclass Point {}`,
      languageOptions: flow,
      errors: [later("Worklet 'a'", 'Point')],
    },
    {
      name: 'Flow: a declare function signature leaves the worklet below it unhoisted',
      code: `const w = () => { 'worklet'; return foo(1); };\ndeclare function foo(x: number): number;\nfunction foo(x) { 'worklet'; return x; }`,
      languageOptions: flow,
      errors: [later("Worklet 'w'", 'foo')],
    },
  ],
};

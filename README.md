# @itin-labs/eslint-plugin-worklet-order

An ESLint rule for React Native apps using worklets (Reanimated, react-native-worklets). It catches a module-level worklet that uses a variable or another worklet defined further down the file, and module-level code that uses a worklet before its declaration. That code passes type checks, then fails at run time.

```sh
npm install --save-dev @itin-labs/eslint-plugin-worklet-order
```

```js
// eslint.config.js
import workletOrder from '@itin-labs/eslint-plugin-worklet-order';

export default [
  // ...your other config
  workletOrder.configs.recommended,
];
```

The package is an ES module, so in a CommonJS config the plugin is the `default` of what `require` returns:

```js
// eslint.config.cjs
const workletOrder = require('@itin-labs/eslint-plugin-worklet-order').default;

module.exports = [workletOrder.configs.recommended];
```

It needs ESLint 9 or later with a flat config (the older `.eslintrc` format isn't supported) and Node 22.12 or later. ESLint lints only `.js`, `.mjs` and `.cjs` files unless a config entry names others, so `.ts` and `.tsx` files need an entry with a TypeScript parser, such as typescript-eslint's, in front of this one.

It's for anyone writing worklets as plain functions at the top of a module, which is the usual way to share math between gesture handlers and animated styles.

## The problem

```js
function landingTop(heights, from, to) {
  'worklet';
  return from + travel(heights, from, to); // travel is undefined here
}

function travel(heights, from, to) {
  'worklet';
  return heights.slice(from, to).reduce((a, b) => a + b, 0);
}
```

This looks fine, since function declarations are hoisted. But the worklets Babel plugin rewrites every function with a `'worklet'` directive into `const name = factory([...captured])`, and the factory call copies each outside variable the worklet uses at the moment the definition runs. `travel` is no longer hoisted, and it isn't set yet when `landingTop` is defined.

React Native's and Expo's Babel presets turn `const` and `let` into `var`, so the worklet silently keeps `undefined` and the app crashes the first time it's called, usually on the UI thread. A class declared further down is different: the module throws a `ReferenceError` when it loads. Tests run through Jest with the same Babel config hit the same `undefined`.

The fix is to define things before the code that uses them:

```js
function travel(heights, from, to) {
  'worklet';
  return heights.slice(from, to).reduce((a, b) => a + b, 0);
}

function landingTop(heights, from, to) {
  'worklet';
  return from + travel(heights, from, to);
}
```

## The rule: `worklet-order/no-capture-before-define`

The recommended config turns it on as an error. It has no options. It reports three things.

A worklet that runs while the module loads and uses a module-level binding that only gets its value further down the file. That's a worklet at the top level, in a top-level object or call, or in a static class field or static block, but not one inside a function or an instance member, which is created later. The binding can be a `const`, `let` or `var`, a class, an enum or namespace, or another worklet, and the use can be anywhere in the worklet, including default parameters and nested functions, because the plugin captures for the whole function.

A worklet that uses the variable it's being assigned to, such as an arrow worklet calling itself or a method reading its own object.

Module-level code that uses a worklet function declared further down, outside any function: `export const handlers = { onEnd: snap }` above `function snap() { 'worklet'; ... }`. The worklets docs list this one as a pitfall.

Files that start with a `'worklet'` directive are understood too: there the plugin makes every top-level function a worklet, so plain function declarations lose their hoisting as well.

So are most functions the plugin makes worklets without a directive: a function passed inline or by name to `useAnimatedStyle`, `useDerivedValue`, `runOnUI`, an animation's callback, a gesture callback such as `Gesture.Pan().onEnd(...)`, and the other calls listed in the rule's docs. A call anywhere in the file counts, so `function styleFn() { return { opacity: OPACITY }; }` above `const OPACITY = 0.5`, used from a component as `useAnimatedStyle(styleFn)`, is reported: the plugin makes `styleFn` a worklet, which captures `OPACITY` before it's set.

It doesn't report imports, configured globals, plain function declarations in ordinary files (they're hoisted with their value), `declare` statements, a named worklet calling itself, worklets marked `'no-worklet-closure'`, uses only in TypeScript types or in a Flow `typeof` outside a worklet, assignments to a variable (`x = 1`, `x += 1`, destructuring), JSX element names, or anything shadowed by a local name. The details and more examples are in [the rule's docs](docs/rules/no-capture-before-define.md).

## How it compares

ESLint's own `no-use-before-define` doesn't fit. With its defaults it reports these cases, but also every helper function and constant used above its definition from inside a function, which is ordinary, safe code. Many configs turn those checks off with `functions: false` and `variables: false`, and then it allows exactly the cases that crash. It doesn't know which functions the Babel plugin rewrites.

[eslint-plugin-reanimated](https://www.npmjs.com/package/eslint-plugin-reanimated) checks a different mistake, calling a plain JavaScript function from a worklet, using type information. Its last release was 2.0.1, in August 2023.

## Limitations

What the rule doesn't catch, or can't:

- Some functions the plugin makes worklets without a directive. The rule follows functions passed to the calls its docs list, and not these, which still capture when they're defined: functions in an object argument, such as `useAnimatedScrollHandler({ onScroll: handleScroll })` or the `use...Gesture` hooks, even when they name a module-level function; layout animation callbacks such as `FadeIn.withCallback(...)`; functions in a config object, such as `withTiming`'s `easing` or `createWorkletRuntime`'s `initializer`; a name that reaches the function through another variable (`const g = f`) or an assignment after its declaration (`let f; f = () => ...`); and a call written as `(0, runOnUI)(f)` or `(api?.runOnUI)(f)`. The lists match react-native-worklets 0.14.1, which a weekly check compares with the newest release; Reanimated 3's own copy of the plugin isn't checked.
- Worklets created inside a function that happens to run while the module loads, such as an IIFE.
- Bindings declared inside a module-level block, like `if (x) { const L = 1; }`, or inside a TypeScript namespace. Only bindings at the top of the module are checked.
- A named `export default function snap() { 'worklet'; ... }`. The plugin replaces it with `export default factory(...)`, so the name `snap` stops existing inside the file, and every use of it throws a `ReferenceError`. The rule reports uses above the declaration, with a message that assumes `snap` becomes a `const` there, and doesn't report uses below it.
- Worklets that call each other in a cycle. No order works, since each captures the other when it's defined; the rule reports one of them. Pass one in as an argument, or merge them.
- Flow types inside a worklet. The plugin skips TypeScript's types when it works out what a worklet captures, but not Flow's, so a type alias or imported type named in an annotation inside a worklet, its parameters and return type included, is captured, and the build erases it: a `ReferenceError` when the worklet is defined. The rule reports this only when the type is declared further down with `type`, `opaque type` or `interface` (not `declare type`), and then its advice to move the declaration doesn't help.
- Worklet classes (a class in a worklet file, or one with `__workletClass`), and worklet methods, which the plugin turns into instance fields created per instance.
- One file at a time, so it can't follow a capture into another module. Imports are always safe for this reason.
- Values that change. A `let` reassigned after the worklet is defined stays at its old value inside the worklet, which is a different problem.
- The plugin's bundle mode. The rule follows the default mode. Bundle mode also captures JSX names, ignores `'no-worklet-closure'` and imports some bindings instead of capturing them, and the plugin's Oxc port only has bundle mode.

CommonJS files and scripts are handled like modules.

## Privacy

The rule only reads the code ESLint gives it, and never uses the network. When it loads, the plugin reads its own package.json to report its name and version; it touches no other files.

## Status and versioning

The RuleTester tests cover every case above, with TypeScript cases through typescript-eslint's parser and Flow cases through hermes-eslint, and check the recommended config end to end. A property-based test runs the rule on 500 generated modules each run, with nested and shadowed uses, and compares it with an oracle that restates the rule's position logic, so it checks the scope handling but can't catch a wrong model of the plugin. A differential test covers that: it runs the real worklets Babel plugin on every test input and checks that the rule reports exactly the captures and early uses Babel's output has. It needs the plugin, which isn't a dev dependency because it pulls in react-native, so CI installs it: a fixed version on every pull request, and the newest release weekly. A plain `npm test` skips it. CI runs the rest on Node 22, 24 and 26 with ESLint 10, and on ESLint 9.0.

Versions are 0.x until the rule has settled. A minor release can report new cases or change messages, and says so in the changelog; a patch release only fixes false positives or crashes. 1.0 will come when:

- it has run on at least two React Native apps for three months without a false positive report open
- the differential test has passed against every plugin release in that time
- the autoworkletized cases are either covered or documented as out of scope for good

## License

MIT

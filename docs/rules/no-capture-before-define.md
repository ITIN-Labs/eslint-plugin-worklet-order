# worklet-order/no-capture-before-define

Disallow worklets that capture a variable before it's set, and module-level uses of a worklet above its declaration.

## Why

The worklets Babel plugin (used by Reanimated and react-native-worklets) turns each function with a `'worklet'` directive into a call to a generated factory:

```js
// what you write
function landingTop(heights, from, to) {
  'worklet';
  return from + travel(heights, from, to);
}

// roughly what runs
const landingTop = (function landingTopFactory([travel]) {
  const landingTop = function (heights, from, to) {
    return from + travel(heights, from, to);
  };
  landingTop.__closure = [travel];
  return landingTop;
})([travel]);
```

Two things follow. The worklet copies every outside variable it uses at the moment its definition runs, and a worklet written as a function declaration becomes a `const`, so it loses hoisting. If `travel` is defined further down, it isn't set when `landingTop` is defined.

React Native's and Expo's Babel presets turn `const` and `let` into `var`, so the worklet silently keeps `undefined` and the app crashes the first time it's called, usually on the UI thread. A class declared further down is different: the module throws a `ReferenceError` when it loads.

This only matters for code that runs while the module loads. A worklet created inside a component or hook is created after the whole module has run.

## What it reports

A worklet that runs while the module loads (at the top level, in a top-level object or call, or in a static class field or static block; not inside a function or an instance member) that uses a module-level binding which gets its value further down the file:

```js
function a() {
  'worklet';
  return b(); // b is a worklet, so it's a const defined below
}
function b() {
  'worklet';
  return 1;
}

const style = () => {
  'worklet';
  return SPRING; // const defined below
};
const SPRING = { damping: 10 };

function c() {
  'worklet';
  const nested = () => LATER; // nested functions are captured with the worklet
  return nested();
}
let LATER = 1;
```

Also a worklet that uses the variable it's being assigned to, because the factory runs before the assignment finishes:

```js
const countdown = (n) => {
  'worklet';
  return n > 0 ? countdown(n - 1) : 0; // countdown isn't set yet
};

const handlers = {
  onEnd() {
    'worklet';
    return handlers.onCancel; // handlers isn't set yet
  },
};
```

For a worklet that calls itself, give the function its own name. A named function refers to itself, and the plugin leaves that alone:

```js
function countdown(n) {
  'worklet';
  return n > 0 ? countdown(n - 1) : 0;
}
```

And module-level code, outside any function, that uses a worklet function declared further down. The worklet is a `const` by then, so the code reads it before it's set:

```js
export const handlers = { onEnd: snap }; // snap is undefined here
const start = snap(); // and this call fails

function snap() {
  'worklet';
  return 0;
}
```

In a file whose first lines include a `'worklet'` directive, the plugin makes every top-level function a worklet, including plain function declarations, arrow functions with expression bodies and the methods of top-level objects. The rule treats them the same way.

## Worklets without a directive

The plugin also adds the directive itself to functions passed to calls it knows. The rule follows it for these:

- The first argument of `useAnimatedStyle`, `useAnimatedProps`, `useDerivedValue`, `useFrameCallback`, `useAnimatedScrollHandler`, `createAnimatedPropAdapter`, `runOnUI`, `scheduleOnUI`, `runOnUISync`, `runOnUIAsync` and `executeOnUIRuntimeSync`.
- The first and second arguments of `useAnimatedReaction`.
- The callbacks of animations: the third and fourth arguments of `withTiming` and `withSpring`, the second of `withDecay` and the fourth of `withRepeat`.
- The second argument of `runOnRuntime`, `runOnRuntimeSync`, `runOnRuntimeAsync`, `scheduleOnRuntime`, their `WithId` forms and `createWorkletRuntime`.
- Every argument of a gesture callback (`onBegin`, `onStart`, `onUpdate`, `onChange`, `onEnd`, `onFinalize`, `onTouchesDown`, `onTouchesMove`, `onTouchesUp`, `onTouchesCancelled`) on a chain that starts with `Gesture.Pan()` or another gesture, like `Gesture.Pan().minDistance(4).onEnd(...)`.

As with the plugin, a call counts by its name alone, whether it's called directly or as a method like `Animated.useDerivedValue(...)`, but not as part of an optional chain (`api?.runOnUI(...)`). The function can be written inline, or passed by the name of a function declaration or of a variable that's set to a function and never assigned again. The call can be anywhere in the file, inside a component too: the plugin adds the directives before it transforms anything, so `useAnimatedStyle(styleFn)` in a component makes the module-level `function styleFn` a worklet, which then captures when the module loads and loses its hoisting.

```js
function styleFn() {
  return { opacity: OPACITY }; // OPACITY isn't set yet when styleFn becomes a worklet
}
const OPACITY = 0.5;

export function Card() {
  return useAnimatedStyle(styleFn); // makes styleFn a worklet
}
```

An inline function only matters at module level, as in `export const pan = Gesture.Pan().onEnd(() => ...)`. Inside a component it's created when the component renders.

These lists come from react-native-worklets 0.14.1. The cases the plugin makes worklets of that the rule doesn't follow are in the README under Limitations.

## What it allows

```js
import { clamp } from './math'; // imports are set before any code runs

function a() {
  'worklet';
  return clamp(helper(), 0, 1); // plain function declarations are hoisted with their value
}
function helper() {
  return 0.5;
}

function Card() {
  const style = () => {
    'worklet';
    return LATER; // created when Card renders, after the module has loaded
  };
}
const LATER = 1;
```

Uses inside TypeScript types (`typeof x`, `as Shape`, type arguments, `implements`), JSX element names and names shadowed by a parameter or local variable aren't captured by the plugin, so they aren't reported either. Nor is a variable the worklet only assigns to, with `=`, `+=` and the like, or as a destructuring target. `x++` and a `for (x of ...)` target do read the variable, and the plugin captures them. Configured globals and other names with no declaration in the file are captured, but they already exist when the module loads, so they're safe. `declare` statements, TypeScript's and Flow's, are erased at build time and never reported.

Flow types are different inside a worklet: the plugin captures a name in a Flow annotation there like any other, so the rule checks it. Outside a worklet, a Flow `typeof snap` above a worklet declaration is erased and isn't reported.

A worklet with a `'no-worklet-closure'` directive captures nothing in the plugin's default mode, so it isn't checked.

What the rule can't see is listed in the README under Limitations.

## Options

None.

## When not to use it

If you don't use worklets.

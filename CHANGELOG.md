# @itin-labs/eslint-plugin-worklet-order

## 0.2.0

### Minor Changes

- d10951c: Changed: the messages no longer say the worklet "gets undefined". With React Native's preset that's what happens to a `const` or `let`, but a class, or a build that keeps block scoping, throws a `ReferenceError` when the module loads instead. They now say the variable isn't set yet, which covers both.
- d10951c: Added: functions the Babel plugin makes worklets without a `'worklet'` directive are checked too. That's a function passed inline or by name to `useAnimatedStyle`, `useDerivedValue`, `runOnUI`, an animation's callback, a `Gesture.Pan()` callback and the other calls the plugin knows, from anywhere in the file. So `useAnimatedStyle(styleFn)` in a component now gets a module-level `function styleFn` reported when it uses a constant declared below it, and module-level code that uses `styleFn` above its declaration is reported as well. The rule's docs list the calls, and the README lists the cases it still doesn't follow.

### Patch Changes

- d10951c: Fixed: a worklet that only assigns to a variable declared further down, with `=`, `+=` and the like or as a destructuring target, is no longer reported. The Babel plugin doesn't capture those. `x++` and a `for (x of ...)` target are still reported, since the plugin captures them.
- d10951c: Fixed: with a Flow parser, a `typeof` in a type above a worklet declaration, and `declare var`, `declare function` or `declare class` below a worklet, are no longer reported. The build erases both. Names in Flow annotations inside a worklet are still checked, because the Babel plugin captures them.

## 0.1.0

### Minor Changes

- 6e6695d: Added: first release, with the `no-capture-before-define` rule and a recommended config. The rule reports worklets that capture a variable set further down the file, worklets that capture the variable they're assigned to, and module-level code that uses a worklet above its declaration, including in worklet files.

---
'@itin-labs/eslint-plugin-worklet-order': minor
---

Added: functions the Babel plugin makes worklets without a `'worklet'` directive are checked too. That's a function passed inline or by name to `useAnimatedStyle`, `useDerivedValue`, `runOnUI`, an animation's callback, a `Gesture.Pan()` callback and the other calls the plugin knows, from anywhere in the file. So `useAnimatedStyle(styleFn)` in a component now gets a module-level `function styleFn` reported when it uses a constant declared below it, and module-level code that uses `styleFn` above its declaration is reported as well. The rule's docs list the calls, and the README lists the cases it still doesn't follow.

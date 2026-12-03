---
'@itin-labs/eslint-plugin-worklet-order': minor
---

Changed: the messages no longer say the worklet "gets undefined". With React Native's preset that's what happens to a `const` or `let`, but a class, or a build that keeps block scoping, throws a `ReferenceError` when the module loads instead. They now say the variable isn't set yet, which covers both.

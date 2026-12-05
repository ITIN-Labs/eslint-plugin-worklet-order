---
'@itin-labs/eslint-plugin-worklet-order': patch
---

Fixed: a worklet that only assigns to a variable declared further down, with `=`, `+=` and the like or as a destructuring target, is no longer reported. The Babel plugin doesn't capture those. `x++` and a `for (x of ...)` target are still reported, since the plugin captures them.

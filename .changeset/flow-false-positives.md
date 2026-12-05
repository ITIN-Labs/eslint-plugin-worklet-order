---
'@itin-labs/eslint-plugin-worklet-order': patch
---

Fixed: with a Flow parser, a `typeof` in a type above a worklet declaration, and `declare var`, `declare function` or `declare class` below a worklet, are no longer reported. The build erases both. Names in Flow annotations inside a worklet are still checked, because the Babel plugin captures them.

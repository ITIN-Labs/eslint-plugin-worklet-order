import type { Rule, Scope } from 'eslint';
import type * as ESTree from 'estree';

type FunctionNode = (ESTree.FunctionDeclaration | ESTree.FunctionExpression | ESTree.ArrowFunctionExpression) &
  Rule.NodeParentExtension;

// The worklets Babel plugin skips identifiers inside TypeScript type positions when it builds a
// closure. ESLint's own types don't know these node types, so they're compared as strings.
const TYPE_POSITIONS = new Set([
  'TSTypeAnnotation',
  'TSTypeQuery',
  'TSTypeReference',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeParameterInstantiation',
  'TSTypeParameterDeclaration',
  'TSClassImplements',
]);
// Outside a worklet, Flow's `typeof x` is erased too. Inside one it isn't: the plugin skips only
// TypeScript's types, so a name in a Flow annotation there is captured like any other.
const ERASED_OUTSIDE_WORKLETS = new Set([...TYPE_POSITIONS, 'TypeofTypeAnnotation']);

// Calls whose function arguments the plugin makes worklets without a directive, with the argument
// positions it looks at, and the gesture chains whose callbacks it does the same for. Copied from
// react-native-worklets 0.14.1: reanimatedFunctionArgsToWorkletize in autoworkletization.ts, and
// gestureHandlerGestureObjects and gestureHandlerBuilderMethods in
// gestureHandlerAutoworkletization.ts, both under plugin/src in its repository and bundled into
// plugin/index.js in the package. The differential test compares them with the installed plugin's
// bundle, so the weekly run against its newest release fails when they change.
export const WORKLET_ARGUMENTS = new Map([
  ['useFrameCallback', [0]],
  ['useAnimatedStyle', [0]],
  ['useAnimatedProps', [0]],
  ['createAnimatedPropAdapter', [0]],
  ['useDerivedValue', [0]],
  ['useAnimatedScrollHandler', [0]],
  ['useAnimatedReaction', [0, 1]],
  ['withTiming', [2, 3]],
  ['withSpring', [2, 3]],
  ['withDecay', [1]],
  ['withRepeat', [3]],
  ['runOnUI', [0]],
  ['executeOnUIRuntimeSync', [0]],
  ['scheduleOnUI', [0]],
  ['runOnUISync', [0]],
  ['runOnUIAsync', [0]],
  ['runOnRuntime', [1]],
  ['runOnRuntimeSync', [1]],
  ['runOnRuntimeAsync', [1]],
  ['scheduleOnRuntime', [1]],
  ['runOnRuntimeSyncWithId', [1]],
  ['runOnRuntimeAsyncWithId', [1]],
  ['scheduleOnRuntimeWithId', [1]],
  ['createWorkletRuntime', [1]],
]);
export const GESTURE_OBJECTS = new Set([
  'Tap',
  'Pan',
  'Pinch',
  'Rotation',
  'Fling',
  'LongPress',
  'ForceTouch',
  'Native',
  'Manual',
  'Race',
  'Simultaneous',
  'Exclusive',
  'Hover',
]);
export const GESTURE_CALLBACKS = new Set([
  'onBegin',
  'onStart',
  'onEnd',
  'onFinalize',
  'onUpdate',
  'onChange',
  'onTouchesDown',
  'onTouchesMove',
  'onTouchesUp',
  'onTouchesCancelled',
]);

export const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow module-level worklets that capture a variable before it is set',
      recommended: true,
      url: 'https://github.com/ITIN-Labs/eslint-plugin-worklet-order/blob/main/docs/rules/no-capture-before-define.md',
    },
    schema: [],
    messages: {
      later:
        "{{worklet}} captures '{{name}}' when it's defined, but '{{name}}' isn't set until further down the file. Move '{{name}}' above the worklet.",
      self: "{{worklet}} captures '{{name}}' while '{{name}}' is still being set. Don't refer to '{{name}}' inside its own value.",
      usedAbove:
        "'{{name}}' is a worklet, which the Babel plugin turns into a const that's only set where it's declared, further down the file, so it isn't set yet here. Move '{{name}}' above this line.",
    },
  },

  create(context) {
    const { sourceCode } = context;
    const program = sourceCode.ast as ESTree.Program;
    // Worklets without a directive of their own: a worklet file's functions, and the functions
    // passed to the calls above, added as the calls are visited.
    const workletized = workletFileFunctions(program);
    const isWorklet = (node: ESTree.Function) => workletized.has(node) || directives(node).includes('worklet');
    const functions: FunctionNode[] = [];

    function markCallbacks(call: ESTree.CallExpression): void {
      const { callee } = call;
      const name =
        callee.type === 'Identifier'
          ? callee.name
          : callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
            ? callee.property.name
            : undefined;
      // The plugin doesn't look at calls in an optional chain.
      if (name === undefined || isOptional(call)) return;
      const positions = WORKLET_ARGUMENTS.get(name);
      const isGestureCallback =
        callee.type === 'MemberExpression' && GESTURE_CALLBACKS.has(name) && hasGesture(callee.object);
      call.arguments.forEach((argument, index) => {
        if (!positions?.includes(index) && !isGestureCallback) return;
        const worklet = functionPassed(argument);
        if (worklet) workletized.add(worklet);
      });
    }

    /** The function an argument is, or the one its name stands for, as far as the plugin follows it. */
    function functionPassed(argument: ESTree.Node): ESTree.Function | undefined {
      if (isFunctionExpression(argument)) return argument;
      if (argument.type !== 'Identifier') return undefined;
      const variable = sourceCode.getScope(argument).references.find((r) => r.identifier === argument)?.resolved;
      // TypeScript's overload signatures are erased; the plugin sees only the implementation.
      const defs = variable?.defs.filter((d) => (d.node.type as string) !== 'TSDeclareFunction');
      const def = defs?.length === 1 ? defs[0] : undefined;
      if (def?.type === 'FunctionName' && def.node.type === 'FunctionDeclaration') return def.node;
      // A variable that keeps the function it starts with. The plugin also follows one that's
      // assigned again, to its last assignment; that isn't followed here.
      const init = def?.type === 'Variable' ? def.node.init : undefined;
      const reassigned = variable?.references.some((r) => r.isWrite() && !r.init);
      return init && isFunctionExpression(init) && !reassigned ? init : undefined;
    }

    function check(node: FunctionNode): void {
      if (!isWorklet(node) || !runsAtLoad(node)) return;
      // The plugin captures nothing for these, outside its bundle mode.
      if (directives(node).includes('no-worklet-closure')) return;
      const [start] = range(node);
      const reported = new Set<Scope.Variable>();

      // `through` holds every reference in the function and the functions nested in it that isn't
      // resolved inside them, which is the same set the Babel plugin captures.
      for (const reference of sourceCode.getScope(node).through) {
        const variable = reference.resolved;
        if (!variable || reported.has(variable) || !isModuleVariable(variable)) continue;
        // The plugin doesn't capture a named worklet's references to itself.
        if (variable.defs.some((def) => def.node === node)) continue;
        // JSX names aren't captured by the plugin outside its bundle mode.
        const identifier = reference.identifier;
        if (identifier.type === 'JSXIdentifier' || isInTypePosition(identifier, node, TYPE_POSITIONS)) continue;
        if (isAssignmentTarget(identifier as Rule.Node)) continue;

        const ready = readyAt(variable, isWorklet);
        if (ready === undefined || ready <= start) continue;

        reported.add(variable);
        const self = variable.defs.some((def) => contains(def.node, node));
        context.report({
          node: identifier,
          messageId: self ? 'self' : 'later',
          data: { worklet: describe(node), name: variable.name },
        });
      }
    }

    // A worklet function declaration loses its hoisting, so module-level code above it that uses
    // it, outside any function, reads it before it's set.
    function checkUsesAbove(): void {
      const globalScope = sourceCode.getScope(program);
      const scopes = [globalScope, ...globalScope.childScopes.filter((scope) => scope.block === program)];
      for (const variable of scopes.flatMap((scope) => scope.variables)) {
        const declaration = variable.defs.find(
          (def) => def.node.type === 'FunctionDeclaration' && !isAmbient(def) && isWorklet(def.node),
        )?.node;
        if (!declaration) continue;
        const [declared] = range(declaration);
        for (const reference of variable.references) {
          // JSX names are identifiers too; ESLint's types just don't say so.
          const node = reference.identifier as Rule.Node;
          if (range(node)[0] >= declared) continue;
          // An export list only links the binding; it doesn't read it.
          if (node.parent?.type === 'ExportSpecifier' || isInTypePosition(node, program, ERASED_OUTSIDE_WORKLETS)) {
            continue;
          }
          if (!runsAtLoad(node)) continue;
          context.report({ node, messageId: 'usedAbove', data: { name: variable.name } });
          break;
        }
      }
    }

    return {
      CallExpression: markCallbacks,
      ':function'(node: FunctionNode) {
        functions.push(node);
      },
      // A call further down the file can make a function above it a worklet, so the checks wait.
      'Program:exit'() {
        functions.forEach(check);
        checkUsesAbove();
      },
    };
  },
};

function directives(node: ESTree.Function): string[] {
  const found: string[] = [];
  if (node.body.type !== 'BlockStatement') return found;
  for (const statement of node.body.body) {
    if (statement.type !== 'ExpressionStatement' || !('directive' in statement)) break;
    found.push((statement as ESTree.Directive).directive);
  }
  return found;
}

function isFunctionExpression(node: ESTree.Node): node is ESTree.FunctionExpression | ESTree.ArrowFunctionExpression {
  return node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression';
}

/** Part of an optional chain from its first `?.` on. */
function isOptional(node: ESTree.Node): boolean {
  if (node.type !== 'CallExpression' && node.type !== 'MemberExpression') return false;
  return node.optional || isOptional(node.type === 'CallExpression' ? node.callee : node.object);
}

/** A chain of method calls with `Gesture.Pan()`, or another gesture, somewhere along it. */
function hasGesture(node: ESTree.Node): boolean {
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false;
  const { object, property } = node.callee;
  const isGesture =
    object.type === 'Identifier' &&
    object.name === 'Gesture' &&
    property.type === 'Identifier' &&
    GESTURE_OBJECTS.has(property.name);
  return isGesture || hasGesture(object);
}

/**
 * In a file whose prologue has 'worklet', the plugin workletizes every top-level function, exported
 * or not, every function a top-level variable is initialized with, and the methods and function
 * values of top-level object literals. Classes become worklet classes, which this rule leaves alone.
 */
function workletFileFunctions(program: ESTree.Program): Set<unknown> {
  const found = new Set<unknown>();
  let isWorkletFile = false;
  for (const statement of program.body) {
    if (statement.type !== 'ExpressionStatement' || !('directive' in statement)) break;
    if (statement.directive === 'worklet') isWorkletFile = true;
  }
  if (!isWorkletFile) return found;

  type Visitable = ESTree.Node | ESTree.MaybeNamedFunctionDeclaration | ESTree.MaybeNamedClassDeclaration;
  const visit = (node: Visitable | null | undefined): void => {
    if (!node) return;
    if (node.type === 'FunctionDeclaration' || node.type.endsWith('FunctionExpression')) {
      found.add(node);
    } else if (node.type === 'ObjectExpression') {
      for (const property of node.properties) if (property.type === 'Property') visit(property.value);
    }
  };
  for (const statement of program.body) {
    const exported = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration';
    const target = exported ? statement.declaration : statement;
    if (target?.type === 'VariableDeclaration') {
      for (const declarator of target.declarations) visit(declarator.init);
    } else if (target?.type === 'FunctionDeclaration' || statement.type === 'ExportDefaultDeclaration') {
      visit(target);
    }
  }
  return found;
}

/**
 * Runs while the module loads. Not inside a function, which runs when it's called. Not in a
 * non-static class member: the plugin turns worklet methods into instance fields, and instance
 * fields run per instance. Static fields and static blocks run when the class is defined.
 */
function runsAtLoad(node: Rule.Node): boolean {
  for (let parent = node.parent; parent && parent.type !== 'Program'; parent = parent.parent) {
    const type: string = parent.type;
    if (type.endsWith('FunctionExpression') || type === 'FunctionDeclaration' || type === 'MethodDefinition') {
      return false;
    }
    if ((type === 'PropertyDefinition' || type === 'AccessorProperty') && !(parent as { static?: boolean }).static) {
      return false;
    }
  }
  return true;
}

function isModuleVariable(variable: Scope.Variable): boolean {
  // Covers modules, scripts and CommonJS. Variables with no definition are configured globals,
  // which exist before any code runs.
  return variable.scope.block.type === 'Program' && variable.defs.length > 0;
}

/** Where in the source the variable first holds its value, or undefined when it always does. */
function readyAt(variable: Scope.Variable, isWorklet: (node: ESTree.Function) => boolean): number | undefined {
  let ready: number | undefined;
  for (const def of variable.defs) {
    // Imports are set before any code runs.
    if (def.type === 'ImportBinding') return undefined;
    // Ambient declarations are erased, which leaves any real declaration of the same name to count.
    if (isAmbient(def)) continue;
    // A function declaration is hoisted with its value, unless it's a worklet: the Babel plugin
    // turns those into `const name = factory(...)`, which isn't set until that line runs.
    if (def.type === 'FunctionName' && def.node.type === 'FunctionDeclaration' && !isWorklet(def.node)) {
      return undefined;
    }
    const [, end] = range(def.node);
    if (ready === undefined || end < ready) ready = end;
  }
  return ready;
}

/** `declare const`, `declare function` and the rest: types only, gone at run time. */
function isAmbient(def: Scope.Definition): boolean {
  // Flow has a node type for each, such as DeclareVariable.
  if ((def.node.type as string).startsWith('Declare')) return true;
  return Boolean((def.node as { declare?: boolean }).declare || (def.parent as { declare?: boolean } | null)?.declare);
}

/**
 * Written to, not read, the way Babel's `isReferenced` sees it, which is what the plugin captures
 * by: the left of `=` or `+=`, and destructuring targets. A plain `for (x of ...)` target and
 * `x++` count as reads.
 */
function isAssignmentTarget(identifier: Rule.Node): boolean {
  // Every identifier in a `through` list has a parent.
  const parent = identifier.parent as ESTree.Node & Rule.NodeParentExtension;
  switch (parent.type) {
    case 'AssignmentExpression':
    case 'AssignmentPattern':
      return parent.left === identifier;
    case 'ArrayPattern':
    case 'RestElement':
      return true;
    case 'Property':
      return parent.value === identifier && parent.parent.type === 'ObjectPattern';
    default:
      return false;
  }
}

function isInTypePosition(identifier: ESTree.Node, until: ESTree.Node, positions: Set<string>): boolean {
  for (let node: Rule.Node | null = (identifier as Rule.Node).parent; node && node !== until; node = node.parent) {
    if (positions.has(node.type)) return true;
  }
  return false;
}

// ESLint always sets range on the nodes it passes to rules.
function range(node: ESTree.Node): [number, number] {
  return node.range as [number, number];
}

function contains(outer: ESTree.Node, inner: ESTree.Node): boolean {
  const [a, b] = range(outer);
  const [c, d] = range(inner);
  return a <= c && d <= b;
}

function describe(node: FunctionNode): string {
  if (node.type !== 'ArrowFunctionExpression' && node.id) return `Worklet '${node.id.name}'`;
  const parent = node.parent;
  if (parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return `Worklet '${parent.id.name}'`;
  if ((parent.type === 'Property' || parent.type === 'PropertyDefinition') && parent.key.type === 'Identifier') {
    return `Worklet '${parent.key.name}'`;
  }
  return 'This worklet';
}

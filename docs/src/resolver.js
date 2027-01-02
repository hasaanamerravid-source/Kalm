import { KalmError } from "./errors.js";
import { parseStringTemplate } from "./parser.js";
import { usesStringValues } from "./wasm.js";

const ALLOWED_GLOBALS = new Set([
  // Language and built-in objects.
  "Array", "ArrayBuffer", "Atomics", "BigInt", "BigInt64Array", "BigUint64Array",
  "Boolean", "DataView", "Date", "Error", "EvalError", "Float32Array", "Float64Array",
  "Function", "Infinity", "Int8Array", "Int16Array", "Int32Array", "Intl", "JSON",
  "Map", "Math", "NaN", "Number", "Object", "Promise", "Proxy", "RangeError",
  "ReferenceError", "Reflect", "RegExp", "Set", "SharedArrayBuffer", "String",
  "Symbol", "SyntaxError", "TypeError", "URIError", "Uint8Array", "Uint8ClampedArray",
  "Uint16Array", "Uint32Array", "WeakMap", "WeakSet", "AggregateError",
  "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "isFinite",
  "isNaN", "parseFloat", "parseInt", "structuredClone", "undefined",
  "abs", "clamp", "ceil", "floor", "join", "len", "lower", "max", "min",
  "round", "trim", "upper",

  // Browser and Web APIs.
  "AbortController", "AbortSignal", "Audio", "Blob", "CSS", "CustomEvent",
  "DOMException", "DocumentFragment", "Element", "Event", "EventTarget", "File",
  "FileReader", "FormData", "Headers", "HTMLElement", "Image", "IntersectionObserver",
  "MessageChannel", "MutationObserver", "Node", "Option", "Request", "ResizeObserver",
  "Response", "SVGElement", "Text", "TextDecoder", "TextEncoder", "URL",
  "URLSearchParams", "WebAssembly", "Worker", "alert", "atob", "btoa", "cancelAnimationFrame",
  "cancelIdleCallback", "clearInterval", "clearTimeout", "confirm", "console", "crypto",
  "document", "fetch", "getComputedStyle", "globalThis", "history", "localStorage",
  "location", "matchMedia", "navigator", "performance", "prompt", "queueMicrotask",
  "requestAnimationFrame", "requestIdleCallback", "screen", "sessionStorage",
  "setInterval", "setTimeout", "window",
]);

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.bindings = new Map();
  }

  child() {
    return new Scope(this);
  }

  hasOwn(name) {
    return this.bindings.has(name);
  }

  declare(name, binding, line = null, kind = "name") {
    if (this.bindings.has(name)) {
      throw new KalmError(`"${name}" is already declared in this block.`, line, `Rename one of the ${kind} declarations.`);
    }
    this.bindings.set(name, binding);
    return binding;
  }

  lookup(name) {
    if (this.bindings.has(name)) return this.bindings.get(name);
    return this.parent ? this.parent.lookup(name) : null;
  }
}

export function resolveProgram(program) {
  return new Resolver(program).resolve();
}

class Resolver {
  constructor(program) {
    this.program = program;
    this.stateNames = new Set(program.state.map((item) => item.name));
    this.functions = new Map(program.functions.map((fn) => [fn.name, fn]));
    this.callEdges = new Map();
    this.rootScope = new Scope();
    this.localCounter = 0;
  }

  error(message, node, hint = "") {
    throw new KalmError(message, node?.line ?? null, hint);
  }

  blockBinding(scope, name, fields) {
    const outer = scope.lookup(name);
    const shadowsBareName = outer && outer.kind !== "state";
    const jsName =
      shadowsBareName || ALLOWED_GLOBALS.has(name) ? `__kalmLocal${++this.localCounter}` : name;
    return { ...fields, name, jsName };
  }

  resolve() {
    for (const declaration of this.program.state) {
      this.rootScope.bindings.set(declaration.name, {
        kind: "state",
        name: declaration.name,
        node: declaration,
      });
    }

    for (const fn of this.program.functions) {
      if (this.stateNames.has(fn.name)) {
        this.error(
          `"${fn.name}" cannot be both a state value and a function.`,
          fn,
          "Rename the state value or the function so every top-level name is unique."
        );
      }
      if (this.rootScope.hasOwn(fn.name)) {
        this.error(`Function "${fn.name}" is declared more than once.`, fn);
      }
      this.rootScope.bindings.set(fn.name, {
        kind: "function",
        name: fn.name,
        node: fn,
      });
    }

    this.resolveFunctions();
    this.resolveStateInitializers();
    this.resolveView();

    return this.program;
  }

  resolveFunctions() {
    const directlyStateful = new Set();
    const fastFunctions = new Set();

    for (const fn of this.program.functions) {
      const ctx = {
        functionName: fn.name,
        inFunction: true,
        loopDepth: 0,
        initializer: null,
        accessesState: false,
        calls: new Set(),
      };
      const scope = this.rootScope.child();

      for (const param of fn.params) {
        scope.declare(param, { kind: "param", name: param, node: fn, immutable: false }, fn.line, "parameter");
      }

      this.resolveStatements(fn.body, scope, ctx);
      this.callEdges.set(fn.name, ctx.calls);
      if (ctx.accessesState) directlyStateful.add(fn.name);
      if (fn.fast && !usesStringValues(fn)) fastFunctions.add(fn.name);
    }

    this.statefulFunctions = this.propagateCalls(directlyStateful);
    this.wasmDependentFunctions = this.propagateCalls(fastFunctions);
  }

  propagateCalls(initial) {
    const affected = new Set(initial);
    let changed = true;

    while (changed) {
      changed = false;
      for (const fn of this.program.functions) {
        if (affected.has(fn.name)) continue;
        const calls = this.callEdges.get(fn.name);
        if (!calls) continue;
        if ([...calls].some((callee) => affected.has(callee))) {
          affected.add(fn.name);
          changed = true;
        }
      }
    }

    return affected;
  }

  resolveStateInitializers() {
    const initialized = new Set();

    for (const declaration of this.program.state) {
      const ctx = {
        functionName: null,
        inFunction: false,
        loopDepth: 0,
        initializer: { declaration, initialized },
        accessesState: undefined,
        calls: null,
      };
      this.resolveExpression(declaration.value, this.rootScope, ctx);
      initialized.add(declaration.name);
    }
  }

  resolveView() {
    const ctx = {
      functionName: null,
      inFunction: false,
      loopDepth: 0,
      initializer: null,
      accessesState: undefined,
      calls: null,
    };

    for (const node of this.program.view) {
      this.resolveViewNode(node, this.rootScope, ctx);
    }
  }

  resolveStatements(statements, scope, ctx) {
    for (const statement of statements || []) {
      this.resolveStatement(statement, scope, ctx);
    }
  }

  resolveStatement(node, scope, ctx) {
    switch (node.type) {
      case "let": {
        if (scope.hasOwn(node.name)) {
          this.error(
            `"${node.name}" is already declared in this block.`,
            node,
            "Choose a different local name or use a nested block."
          );
        }
        this.resolveExpression(node.value, scope, ctx);
        const binding = this.blockBinding(scope, node.name, { kind: "let", node, immutable: false });
        node.binding = binding;
        scope.declare(node.name, binding, node.line, "variable");
        return;
      }

      case "assign": {
        this.resolveAssignmentTarget(node.target, scope, ctx);
        this.resolveExpression(node.value, scope, ctx);
        return;
      }

      case "expression":
        this.resolveExpression(node.expression, scope, ctx);
        return;

      case "return":
        if (!ctx.inFunction) {
          this.error('"return" can only be used inside a function.', node);
        }
        if (node.argument) this.resolveExpression(node.argument, scope, ctx);
        return;

      case "break":
        if (ctx.loopDepth <= 0) {
          this.error('"break" can only be used inside a loop.', node);
        }
        return;

      case "continue":
        if (ctx.loopDepth <= 0) {
          this.error('"continue" can only be used inside a loop.', node);
        }
        return;

      case "if": {
        this.resolveExpression(node.condition, scope, ctx);
        this.resolveStatements(node.consequent, scope.child(), ctx);
        if (node.alternate) this.resolveStatements(node.alternate, scope.child(), ctx);
        return;
      }

      case "while": {
        this.resolveExpression(node.condition, scope, ctx);
        this.resolveStatements(node.body, scope.child(), { ...ctx, loopDepth: ctx.loopDepth + 1 });
        return;
      }

      case "for": {
        this.resolveExpression(node.iterable, scope, ctx);
        const bodyScope = scope.child();
        const seen = new Set();
        node.bindings = [];
        for (const name of node.names) {
          if (seen.has(name)) {
            this.error(`Loop variable "${name}" is declared more than once.`, node);
          }
          seen.add(name);
          const binding = this.blockBinding(bodyScope, name, { kind: "loop", node, immutable: true });
          node.bindings.push(binding);
          bodyScope.declare(name, binding, node.line, "loop variable");
        }
        this.resolveStatements(node.body, bodyScope, { ...ctx, loopDepth: ctx.loopDepth + 1 });
        return;
      }

      default:
        this.error(`Unknown statement type "${node.type}".`, node);
    }
  }

  resolveAssignmentTarget(node, scope, ctx) {
    if (!node || (node.type !== "identifier" && node.type !== "member")) {
      this.error("The left side of an assignment must be a variable, member, or index.", node);
    }

    if (node.type === "member") {
      this.resolveExpression(node, scope, ctx);
      return;
    }

    const binding = this.resolveIdentifier(node, scope, ctx);
    if (binding.kind === "function") {
      this.error(`Cannot assign to function "${binding.name}".`, node);
    }
    if (binding.kind === "global") {
      this.error(`Cannot assign to built-in "${binding.name}".`, node);
    }
    if (binding.immutable) {
      this.error(`Cannot assign to loop variable "${binding.name}".`, node, "Copy it into a local variable first.");
    }
  }

  resolveExpression(node, scope, ctx) {
    if (node == null || typeof node !== "object") return;

    switch (node.type) {
      case "number":
      case "boolean":
      case "null":
        return;

      case "string":
        node.template = this.resolveTemplate(node.raw, node.line, scope, ctx);
        return;

      case "identifier":
        this.resolveIdentifier(node, scope, ctx);
        return;

      case "member":
        this.resolveExpression(node.object, scope, ctx);
        if (node.computed) this.resolveExpression(node.property, scope, ctx);
        return;

      case "call": {
        this.resolveExpression(node.callee, scope, ctx);
        if (node.callee.type === "identifier" && node.callee.binding?.kind === "function") {
          const calleeName = node.callee.binding.name;
          if (ctx.calls) ctx.calls.add(calleeName);
          if (ctx.initializer) this.checkInitializerCall(node, calleeName, ctx);
        }
        for (const argument of node.args) {
          this.resolveExpression(argument, scope, ctx);
          if (argument.type === "identifier" && argument.binding?.kind === "function") {
            if (ctx.initializer) {
              this.checkInitializerCall(argument, argument.binding.name, ctx);
            }
          }
        }
        return;
      }

      case "array":
        for (const element of node.elements) this.resolveExpression(element, scope, ctx);
        return;

      case "object":
        for (const property of node.properties) this.resolveExpression(property.value, scope, ctx);
        return;

      case "unary":
        this.resolveExpression(node.argument, scope, ctx);
        return;

      case "binary":
        this.resolveExpression(node.left, scope, ctx);
        this.resolveExpression(node.right, scope, ctx);
        return;

      case "ternary":
        this.resolveExpression(node.test, scope, ctx);
        this.resolveExpression(node.consequent, scope, ctx);
        this.resolveExpression(node.alternate, scope, ctx);
        return;

      default:
        this.error(`Unknown expression type "${node.type}".`, node);
    }
  }

  resolveTemplate(raw, line, scope, ctx) {
    const template = parseStringTemplate(raw, line ?? null);
    if (template) {
      for (const part of template) {
        if (part.type === "expression") this.resolveExpression(part.node, scope, ctx);
      }
    }
    return template;
  }

  checkInitializerCall(node, calleeName, ctx) {
    const current = ctx.initializer.declaration;
    if (this.wasmDependentFunctions.has(calleeName)) {
      this.error(
        `State "${current.name}" cannot call "${calleeName}" during initialization because WebAssembly is only ready after state is created.`,
        node,
        "Move the call into a function or event handler that runs after startup."
      );
    }
    if (this.statefulFunctions.has(calleeName)) {
      this.error(
        `State "${current.name}" cannot call "${calleeName}" during initialization because it reads or writes state before state is initialized.`,
        node,
        "Inline the pure calculation or move the state dependency into a function called later."
      );
    }
  }

  resolveIdentifier(node, scope, ctx) {
    const name = node.value;
    let binding = scope.lookup(name);

    if (!binding) {
      if (ALLOWED_GLOBALS.has(name)) {
        binding = { kind: "global", name };
      } else {
        this.error(
          `Unknown variable or function "${name}".`,
          node,
          "Declare it in state, as a function, or as a local variable before using it."
        );
      }
    }

    node.binding = binding;

    if (binding.kind === "state") {
      if (ctx.functionName) ctx.accessesState = true;
      if (ctx.initializer) {
        const { declaration, initialized } = ctx.initializer;
        if (name === declaration.name) {
          this.error(
            `State "${name}" cannot reference itself during initialization.`,
            declaration,
            "Give it an initial value first, then update it in a function."
          );
        }
        if (!initialized.has(name)) {
          this.error(
            `State "${name}" is used before it is declared in "${declaration.name}".`,
            declaration,
            `Move "${name}" above "${declaration.name}" so its initializer can read it.`
          );
        }
      }
    }

    return binding;
  }

  resolveViewNode(node, scope, ctx) {
    switch (node.type) {
      case "view-text":
        node.template = this.resolveTemplate(node.raw, node.line, scope, ctx);
        return;

      case "view-if": {
        this.resolveExpression(node.condition, scope, ctx);
        for (const child of node.consequent) this.resolveViewNode(child, scope.child(), ctx);
        if (node.alternate) {
          for (const child of node.alternate) this.resolveViewNode(child, scope.child(), ctx);
        }
        return;
      }

      case "view-for": {
        this.resolveExpression(node.iterable, scope, ctx);
        const loopScope = scope.child();
        const seen = new Set();
        for (const name of node.names) {
          if (seen.has(name)) {
            this.error(`Loop variable "${name}" is declared more than once.`, node);
          }
          seen.add(name);
          loopScope.declare(
            name,
            { kind: "loop", name, node, immutable: true },
            node.line,
            "loop variable"
          );
        }
        for (const child of node.children) this.resolveViewNode(child, loopScope, ctx);
        return;
      }

      case "element":
        this.resolveElement(node, scope, ctx);
        return;

      default:
        this.error(`Unknown view node type "${node.type}".`, node);
    }
  }

  resolveElement(node, scope, ctx) {
    for (const attribute of node.attributes) {
      if (attribute.name === "bind") {
        if (attribute.value.kind !== "expression") {
          this.error("bind needs a state variable, for example: bind=draft", node);
        }
        this.resolveExpression(attribute.value.node, scope, ctx);
        const target = attribute.value.node;
        if (target.type !== "identifier" && target.type !== "member") {
          this.error("bind needs a state variable, for example: bind=draft", node);
        }
        if (target.type === "identifier") {
          const binding = target.binding;
          if (binding && (binding.kind === "function" || binding.kind === "global")) {
            this.error(`bind cannot target "${binding.name}" because it is not writable state or a local variable.`, node);
          }
          if (binding?.immutable) {
            this.error(`bind cannot target loop variable "${binding.name}".`, node);
          }
        }
        continue;
      }

      if (attribute.value.kind === "string") {
        attribute.value.template = this.resolveTemplate(attribute.value.raw, node.line, scope, ctx);
      } else if (attribute.value.kind === "expression") {
        this.resolveExpression(attribute.value.node, scope, ctx);
      }
    }

    for (const text of node.texts) {
      text.template = this.resolveTemplate(text.raw, text.line ?? node.line, scope, ctx);
    }

    for (const event of node.events) {
      const handlerScope = scope.child();
      handlerScope.declare("event", { kind: "event", name: "event", node: event, immutable: false }, node.line, "event");
      const handlerCtx = {
        functionName: null,
        inFunction: true,
        loopDepth: 0,
        initializer: null,
        accessesState: undefined,
        calls: null,
      };
      this.resolveStatements(event.statements, handlerScope, handlerCtx);
    }

    for (const child of node.children) {
      this.resolveViewNode(child, scope, ctx);
    }
  }
}

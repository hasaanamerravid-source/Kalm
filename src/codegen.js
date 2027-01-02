import { decodeString } from "./lexer.js";
import { dewRuntime } from "./runtime.js";
import { generateWasm, getWasmFunctions } from "./wasm.js";
import { KalmError } from "./errors.js";
import { buildSourceMap, sourceMapComment } from "./sourcemap.js";
import { stdlibPrelude } from "./stdlib.js";

class Writer {
  constructor(level = 1) {
    this.level = level;
    this.lines = [];
  }

  line(text = "") {
    this.lines.push(`${"  ".repeat(Math.max(0, this.level))}${text}`);
  }

  toString() {
    return this.lines.join("\n");
  }
}

const BINARY_OPERATORS = {
  "+": "+",
  "-": "-",
  "*": "*",
  "/": "/",
  "%": "%",
  "==": "===",
  "!=": "!==",
  "===": "===",
  "!==": "!==",
  "<": "<",
  ">": ">",
  "<=": "<=",
  ">=": ">=",
  "&&": "&&",
  "||": "||",
  and: "&&",
  or: "||",
};

const UNARY_OPERATORS = {
  "!": "!",
  not: "!",
  "-": "-",
  "+": "+",
};

function eventPropertyName(eventName) {
  const name = String(eventName);
  return `on${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

function collectMinLine(nodes, lines) {
  for (const node of nodes || []) {
    if (node && node.line != null) lines.push(node.line - 1);
    for (const key of ["consequent", "alternate", "children", "params"]) {
      const value = node[key];
      if (Array.isArray(value)) collectMinLine(value, lines);
    }
  }
}

// Compute, for each generated JS line, the 0-based source line it belongs to.
// Lines before the first mapped construct (the state initializer, a
// function declaration, or the render function) have no mapping.
function computeSourceMapOwners(js, program) {
  const lines = js.split("\n");
  const owners = new Array(lines.length).fill(null);

  const fnLines = new Map();
  for (const fn of program.functions) {
    fnLines.set(fn.name, fn.line - 1);
    if (fn.fast) fnLines.set("__kalmJs_" + fn.name, fn.line - 1);
  }

  let stateAnchor = null;
  if (program.state.length) {
    stateAnchor = Math.min(...program.state.map((item) => item.line - 1));
  }

  const viewLines = [];
  collectMinLine(program.view, viewLines);
  let viewAnchor = viewLines.length ? Math.min(...viewLines) : null;

  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^const S = __kalmApp\.state\(/.test(line)) {
      current = stateAnchor;
    } else {
      const match = /^function (\w+)\(/.exec(line);
      if (match) {
        current = fnLines.get(match[1]) ?? null;
      } else if (/^function __kalmRender\(\) \{/.test(line)) {
        current = viewAnchor;
      }
    }
    owners[i] = current;
  }

  return owners;
}

export class Generator {
  constructor(program) {
    this.program = program;
  }

  /* ------------------------------- strings ------------------------------- */

  stringValue(value, initializer = false) {
    if (!value) return JSON.stringify("");
    if (!value.template) return JSON.stringify(decodeString(value.raw ?? "", value.line ?? null));

    let output = "`";
    for (const part of value.template) {
      if (part.type === "text") {
        output += part.value;
      } else {
        output += "${" + this.expr(part.node, initializer) + "}";
      }
    }
    output += "`";
    return output;
  }

  objectKey(key, initializer = false) {
    if (key.type === "identifier") return JSON.stringify(key.value);
    if (key.type === "number") return key.value;
    if (key.type === "string") return JSON.stringify(decodeString(key.raw, key.line ?? null));
    return this.expr(key, initializer);
  }

  /* ------------------------------ expressions ----------------------------- */

  expr(node, initializer = false) {
    if (node == null) return "null";

    switch (node.type) {
      case "number":
        return node.value;

      case "string":
        return this.stringValue(node, initializer);

      case "boolean":
        return node.value ? "true" : "false";

      case "null":
        return "null";

      case "identifier": {
        if (node.binding?.kind === "state") {
          return initializer ? node.value : `S.${node.value}`;
        }
        return node.binding?.jsName || node.value;
      }

      case "member": {
        const object = this.expr(node.object, initializer);
        if (node.computed) {
          return `${object}[${this.expr(node.property, initializer)}]`;
        }
        return `${object}.${node.property.value}`;
      }

      case "call": {
        const callee = this.expr(node.callee, initializer);
        const args = node.args.map((arg) => this.expr(arg, initializer)).join(", ");
        return `${callee}(${args})`;
      }

      case "array":
        return `[${node.elements.map((item) => this.expr(item, initializer)).join(", ")}]`;

      case "object": {
        const properties = node.properties
          .map((property) => `${this.objectKey(property.key, initializer)}: ${this.expr(property.value, initializer)}`)
          .join(", ");
        return `{${properties}}`;
      }

      case "unary": {
        const operator = UNARY_OPERATORS[node.operator] || node.operator;
        return `(${operator}${this.expr(node.argument, initializer)})`;
      }

      case "binary": {
        const operator = BINARY_OPERATORS[node.operator] || node.operator;
        return `(${this.expr(node.left, initializer)} ${operator} ${this.expr(node.right, initializer)})`;
      }

      case "ternary":
        return `(${this.expr(node.test, initializer)} ? ${this.expr(node.consequent, initializer)} : ${this.expr(node.alternate, initializer)})`;

      default:
        throw new KalmError(`Cannot generate code for expression type "${node.type}".`, node.line);
    }
  }

  /* ------------------------------ statements ------------------------------ */

  statementsToText(statements, level = 2) {
    const writer = new Writer(level);
    this.statements(statements, writer);
    return writer.toString();
  }

  statements(statements, writer) {
    for (const statement of statements || []) {
      this.statement(statement, writer);
    }
  }

  statement(node, writer) {
    switch (node.type) {
      case "let":
        writer.line(`let ${node.binding?.jsName || node.name} = ${this.expr(node.value)};`);
        return;

      case "assign": {
        const target = this.expr(node.target);
        writer.line(`${target} ${node.op} ${this.expr(node.value)};`);
        return;
      }

      case "expression":
        writer.line(`${this.expr(node.expression)};`);
        return;

      case "return":
        writer.line(node.argument ? `return ${this.expr(node.argument)};` : "return;");
        return;

      case "break":
        writer.line("break;");
        return;

      case "continue":
        writer.line("continue;");
        return;

      case "if": {
        writer.line(`if (${this.expr(node.condition)}) {`);
        writer.level++;
        this.statements(node.consequent, writer);
        writer.level--;

        if (node.alternate && node.alternate.length) {
          writer.line("} else {");
          writer.level++;
          this.statements(node.alternate, writer);
          writer.level--;
        }

        writer.line("}");
        return;
      }

      case "while": {
        writer.line(`while (${this.expr(node.condition)}) {`);
        writer.level++;
        this.statements(node.body, writer);
        writer.level--;
        writer.line("}");
        return;
      }

      case "for": {
        const iterable = this.expr(node.iterable);
        const names = (node.bindings || node.names.map((name) => ({ jsName: name }))).map(
          (binding) => binding.jsName || binding.name
        );
        if (names.length === 1) {
          writer.line(`for (const ${names[0]} of ${iterable}) {`);
        } else {
          const [valueName, indexName] = names;
          writer.line(`for (const [${indexName}, ${valueName}] of ${iterable}.entries()) {`);
        }
        writer.level++;
        this.statements(node.body, writer);
        writer.level--;
        writer.line("}");
        return;
      }

      default:
        throw new KalmError(`Cannot generate code for statement type "${node.type}".`, node.line);
    }
  }

  function(functionNode, nameOverride = null) {
    const body = this.statementsToText(functionNode.body, 1);
    const functionName = nameOverride || functionNode.name;
    return `function ${functionName}(${functionNode.params.join(", ")}) {\n${body}\n}`;
  }

  stateObject() {
    if (!this.program.state.length) return "{}";

    // Declare state values in order so later initializers can safely reference
    // earlier ones without needing the reactive proxy before it exists.
    const declarations = this.program.state.map((item) => {
      return `  const ${item.name} = ${this.expr(item.value, true)};`;
    });
    const properties = this.program.state.map((item) => {
      return `  ${JSON.stringify(item.name)}: ${item.name}`;
    });

    return `(() => {\n${declarations.join("\n")}\n  return {\n${properties.join(",\n")}\n  };\n})()`;
  }

  /* --------------------------------- view -------------------------------- */

  attributeValue(value, initializer = false) {
    if (!value) return "true";
    if (value.kind === "boolean") return "true";
    if (value.kind === "string") return this.stringValue(value, initializer);
    if (value.kind === "expression") return this.expr(value.node, initializer);
    return "null";
  }

  staticAttribute(element, name) {
    const attribute = element.attributes.find((item) => item.name === name);
    if (!attribute || attribute.value.kind !== "string") return null;
    return decodeString(attribute.value.raw, element?.line ?? null);
  }

  view(node) {
    switch (node.type) {
      case "view-text":
        return this.stringValue(node);

      case "view-if": {
        const condition = this.expr(node.condition);
        const thenChildren = node.consequent.map((child) => this.view(child)).join(", ");
        const elseChildren = node.alternate
          ? node.alternate.map((child) => this.view(child)).join(", ")
          : "";
        return `Dew.when(${condition}, () => [${thenChildren}], () => [${elseChildren}])`;
      }

      case "view-for": {
        const iterable = this.expr(node.iterable);
        const params = node.names.join(", ");
        const children = node.children.map((child) => this.view(child)).join(", ");
        return `Dew.each(${iterable}, (${params}) => [${children}])`;
      }

      case "element":
        return this.element(node);

      default:
        throw new KalmError(`Cannot generate code for view node "${node.type}".`, node.line);
    }
  }

  element(node) {
    const properties = new Map();
    const classParts = [];
    const eventChunks = new Map();

    if (node.id) properties.set("id", JSON.stringify(node.id));
    if (node.classes.length) classParts.push(JSON.stringify(node.classes.join(" ")));

    const addEventChunk = (eventName, chunk) => {
      if (!eventChunks.has(eventName)) eventChunks.set(eventName, []);
      eventChunks.get(eventName).push(chunk);
    };

    for (const attribute of node.attributes) {
      if (attribute.name === "class") {
        classParts.push(this.attributeValue(attribute.value));
        continue;
      }

      if (attribute.name === "bind") {
        if (attribute.value.kind !== "expression") {
          throw new KalmError("bind needs a state variable, for example: bind=draft", node.line);
        }

        const target = this.expr(attribute.value.node);
        const inputType = this.staticAttribute(node, "type");

        if (inputType === "checkbox") {
          properties.set("checked", target);
          addEventChunk("change", `${target} = event.target.checked;`);
        } else if (node.tag === "select") {
          properties.set("value", target);
          addEventChunk("change", `${target} = event.target.value;`);
        } else if (inputType === "radio") {
          // A radio group binds one state value; each radio is checked when
          // its own value matches the bound state.
          const radioValue = this.staticAttribute(node, "value");
          const checked = radioValue == null
            ? "false"
            : `(${target} === ${JSON.stringify(radioValue)})`;
          properties.set("checked", checked);
          addEventChunk("change", `${target} = event.target.value;`);
        } else if (inputType === "number" || inputType === "range") {
          properties.set("value", target);
          addEventChunk(
            "input",
            `${target} = Number.isNaN(event.target.valueAsNumber) ? null : event.target.valueAsNumber;`
          );
        } else {
          properties.set("value", target);
          addEventChunk("input", `${target} = event.target.value;`);
        }
        continue;
      }

      const value = this.attributeValue(attribute.value);
      properties.set(attribute.name, value);
    }

    for (const event of node.events) {
      const body = this.statementsToText(event.statements, 3);
      addEventChunk(event.name, body);
    }

    for (const [eventName, chunks] of eventChunks) {
      const propertyName = eventPropertyName(eventName);
      const body = chunks.join("\n");
      properties.set(propertyName, `(event) => {\n${body}\n    }`);
    }

    if (classParts.length) {
      properties.set("class", `[${classParts.join(", ")}]`);
    }

    const propertyText = Array.from(properties.entries())
      .map(([key, value]) => {
        const safeKey = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
        return `${safeKey}: ${value}`;
      })
      .join(", ");

    const children = [];
    for (const text of node.texts) children.push(this.stringValue(text));
    for (const child of node.children) children.push(this.view(child));

    return `Dew.h(${JSON.stringify(node.tag)}, {${propertyText}}, [${children.join(", ")}])`;
  }

  renderFunction() {
    const body = this.program.view.map((node) => this.view(node)).join(",\n");
    return `function __kalmRender() {\n  return [\n${body ? `    ${body}` : ""}\n  ];\n}`;
  }

  /* --------------------------------- css --------------------------------- */

  cssRule(node, depth = 0) {
    const indent = "  ".repeat(depth);
    const childIndent = "  ".repeat(depth + 1);
    let output = `${indent}${node.text.trim()} {\n`;

    for (const child of node.children) {
      if (child.children.length > 0) {
        output += this.cssRule(child, depth + 1);
      } else {
        const declaration = child.text.trim().replace(/;+\s*$/, "");
        const suffix = /^\/\*[\s\S]*\*\/$/.test(declaration) ? "" : ";";
        output += `${childIndent}${declaration}${suffix}\n`;
      }
    }

    output += `${indent}}\n`;
    return output;
  }

  css() {
    return this.program.styles.map((node) => this.cssRule(node, 0)).join("\n");
  }

  /* ---------------------------------- js --------------------------------- */

  fastWrapper(fn) {
    const args = fn.params.join(", ");
    const forwarded = fn.params.join(", ");
    return `function ${fn.name}(${args}) {
  if (__kalmWasmExports && typeof __kalmWasmExports.${fn.name} === "function") {
    return __kalmWasmExports.${fn.name}(${forwarded});
  }
  return __kalmJs_${fn.name}(${forwarded});
}`;
  }

  javascript(target = "#app") {
    const runtimeSource = dewRuntime.toString();
    const state = this.stateObject();
    const fastFunctions = this.program.functions.filter((fn) => fn.fast);
    const normalFunctions = this.program.functions.filter((fn) => !fn.fast);
    const wasmFunctions = getWasmFunctions(fastFunctions);
    const wasmBytes = generateWasm(wasmFunctions);

    const fallbacks = fastFunctions
      .map((fn) => this.function(fn, `__kalmJs_${fn.name}`))
      .join("\n\n");
    const wrappers = fastFunctions.map((fn) => this.fastWrapper(fn)).join("\n\n");

    let wasmSetup = "";
    if (wasmFunctions.length) {
      const byteList = Array.from(wasmBytes).join(", ");
      wasmSetup += `const __kalmWasmBytes = new Uint8Array([${byteList}]);
let __kalmWasmExports = null;
try {
  __kalmWasmExports = new WebAssembly.Instance(new WebAssembly.Module(__kalmWasmBytes), {}).exports;
} catch (__kalmWasmError) {
  console.warn("Kalm WebAssembly unavailable; using JavaScript fallback.", __kalmWasmError);
}

`;
    } else if (fastFunctions.length) {
      wasmSetup += "let __kalmWasmExports = null;\n\n";
    }
    if (fastFunctions.length) {
      wasmSetup += `${fallbacks}

${wrappers}

`;
    }

    const functions = normalFunctions.map((fn) => this.function(fn)).join("\n\n");
    const render = this.renderFunction();
    const functionExports = this.program.functions.map((fn) => `${fn.name}: ${fn.name}`).join(", ");

    const js = `"use strict";

${stdlibPrelude()}

const Dew = (${runtimeSource})();
const __kalmApp = Dew.create(__kalmRender);
const S = __kalmApp.state(${state});

${wasmSetup}${functions}

${render}

__kalmApp.mount(${JSON.stringify(target)});
if (typeof window !== "undefined") {
  window.__kalm = {
    S: S,
    app: __kalmApp,
    render: __kalmRender,
    functions: { ${functionExports} }
  };
}
`;
    const owners = computeSourceMapOwners(js, this.program);
    const map = buildSourceMap(js.split("\n"), owners);
    return js + "\n" + sourceMapComment(map) + "\n";
  }
}

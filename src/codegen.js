import { decodeString } from "./lexer.js";
import { parseExpression } from "./parser.js";
import { dewRuntime } from "./runtime.js";
import { generateWasm } from "./wasm.js";
import { KalmError } from "./errors.js";

class Scope {
  constructor(stateNames, parent = null) {
    this.stateNames = stateNames;
    this.parent = parent;
    this.locals = new Set();
  }

  declare(name) {
    this.locals.add(name);
  }

  isLocal(name) {
    if (this.locals.has(name)) return true;
    return this.parent ? this.parent.isLocal(name) : false;
  }

  isState(name) {
    if (this.isLocal(name)) return false;
    if (this.parent) return this.parent.isState(name);
    return this.stateNames.has(name);
  }

  child() {
    return new Scope(this.stateNames, this);
  }
}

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

function collectLocalNames(statements, names = new Set()) {
  for (const statement of statements || []) {
    if (!statement) continue;

    if (statement.type === "let") names.add(statement.name);
    if (statement.type === "for") {
      for (const name of statement.names) names.add(name);
    }

    if (statement.consequent) collectLocalNames(statement.consequent, names);
    if (statement.alternate) collectLocalNames(statement.alternate, names);
    if (statement.body) collectLocalNames(statement.body, names);
  }

  return names;
}

function unescapeInterpolation(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") {
      const next = text[i + 1];
      if (next === "\\" || next === '"' || next === "'") {
        out += next;
        i++;
        continue;
      }
    }
    out += text[i];
  }
  return out;
}

function eventPropertyName(eventName) {
  const name = String(eventName);
  return `on${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

export class Generator {
  constructor(program) {
    this.program = program;
    this.stateNames = new Set(program.state.map((item) => item.name));
    this.rootScope = new Scope(this.stateNames);
    this.initializerScope = new Scope(new Set());
  }

  /* ------------------------------- strings ------------------------------- */

  string(raw, scope) {
    if (typeof raw !== "string") return JSON.stringify(String(raw ?? ""));

    let hasInterpolation = false;
    for (let i = 0; i < raw.length - 1; i++) {
      if (raw[i] !== "{") continue;
      let backslashes = 0;
      for (let j = i - 1; j >= 0 && raw[j] === "\\"; j--) backslashes++;
      if (backslashes % 2 === 0) {
        hasInterpolation = true;
        break;
      }
    }

    if (!hasInterpolation) {
      return JSON.stringify(decodeString(raw));
    }

    const content = raw.slice(1, -1);
    let output = "`";

    for (let i = 0; i < content.length; i++) {
      const ch = content[i];

      if (ch === "\\") {
        output += ch + (content[i + 1] || "");
        i++;
        continue;
      }

      if (ch === "`") {
        output += "\\`";
        continue;
      }

      if (ch === "$" && content[i + 1] === "{") {
        output += "\\${";
        i++;
        continue;
      }

      if (ch === "{") {
        let depth = 1;
        let quote = null;
        let end = -1;

        for (let j = i + 1; j < content.length; j++) {
          const current = content[j];

          if (current === "\\") {
            j++;
            continue;
          }

          if (quote) {
            if (current === quote) quote = null;
            continue;
          }

          if (current === '"' || current === "'" || current === "`") {
            quote = current;
          } else if (current === "{") {
            depth++;
          } else if (current === "}") {
            depth--;
            if (depth === 0) {
              end = j;
              break;
            }
          }
        }

        if (end === -1) {
          throw new KalmError("A string interpolation is missing its closing }.");
        }

        const expressionText = unescapeInterpolation(content.slice(i + 1, end));
        const expression = parseExpression(expressionText);
        output += "${" + this.expr(expression, scope) + "}";
        i = end;
        continue;
      }

      output += ch;
    }

    output += "`";
    return output;
  }

  objectKey(key, scope) {
    if (key.type === "identifier") return JSON.stringify(key.value);
    if (key.type === "number") return key.value;
    if (key.type === "string") return JSON.stringify(decodeString(key.raw));
    return this.expr(key, scope);
  }

  /* ------------------------------ expressions ----------------------------- */

  expr(node, scope = this.rootScope) {
    if (node == null) return "null";

    switch (node.type) {
      case "number":
        return node.value;

      case "string":
        return this.string(node.raw, scope);

      case "boolean":
        return node.value ? "true" : "false";

      case "null":
        return "null";

      case "identifier": {
        const name = node.value;
        if (scope.isState(name)) return `S.${name}`;
        return name;
      }

      case "member": {
        const object = this.expr(node.object, scope);
        if (node.computed) {
          return `${object}[${this.expr(node.property, scope)}]`;
        }
        return `${object}.${node.property.value}`;
      }

      case "call": {
        const callee = this.expr(node.callee, scope);
        const args = node.args.map((arg) => this.expr(arg, scope)).join(", ");
        return `${callee}(${args})`;
      }

      case "array":
        return `[${node.elements.map((item) => this.expr(item, scope)).join(", ")}]`;

      case "object": {
        const properties = node.properties
          .map((property) => `${this.objectKey(property.key, scope)}: ${this.expr(property.value, scope)}`)
          .join(", ");
        return `{${properties}}`;
      }

      case "unary": {
        const operator = UNARY_OPERATORS[node.operator] || node.operator;
        return `(${operator}${this.expr(node.argument, scope)})`;
      }

      case "binary": {
        const operator = BINARY_OPERATORS[node.operator] || node.operator;
        return `(${this.expr(node.left, scope)} ${operator} ${this.expr(node.right, scope)})`;
      }

      case "ternary":
        return `(${this.expr(node.test, scope)} ? ${this.expr(node.consequent, scope)} : ${this.expr(node.alternate, scope)})`;

      default:
        throw new KalmError(`Cannot generate code for expression type "${node.type}".`);
    }
  }

  /* ------------------------------ statements ------------------------------ */

  statementsToText(statements, scope, level = 2) {
    const writer = new Writer(level);
    this.statements(statements, scope, writer);
    return writer.toString();
  }

  statements(statements, scope, writer) {
    for (const statement of statements || []) {
      this.statement(statement, scope, writer);
    }
  }

  statement(node, scope, writer) {
    switch (node.type) {
      case "let":
        writer.line(`let ${node.name} = ${this.expr(node.value, scope)};`);
        return;

      case "assign": {
        const target = this.expr(node.target, scope);
        writer.line(`${target} ${node.op} ${this.expr(node.value, scope)};`);
        return;
      }

      case "expression":
        writer.line(`${this.expr(node.expression, scope)};`);
        return;

      case "return":
        writer.line(node.argument ? `return ${this.expr(node.argument, scope)};` : "return;");
        return;

      case "break":
        writer.line("break;");
        return;

      case "continue":
        writer.line("continue;");
        return;

      case "if": {
        writer.line(`if (${this.expr(node.condition, scope)}) {`);
        writer.level++;
        this.statements(node.consequent, scope, writer);
        writer.level--;

        if (node.alternate && node.alternate.length) {
          writer.line("} else {");
          writer.level++;
          this.statements(node.alternate, scope, writer);
          writer.level--;
        }

        writer.line("}");
        return;
      }

      case "while": {
        writer.line(`while (${this.expr(node.condition, scope)}) {`);
        writer.level++;
        this.statements(node.body, scope, writer);
        writer.level--;
        writer.line("}");
        return;
      }

      case "for": {
        const iterable = this.expr(node.iterable, scope);
        if (node.names.length === 1) {
          writer.line(`for (const ${node.names[0]} of ${iterable}) {`);
        } else {
          const [valueName, indexName] = node.names;
          writer.line(`for (const [${indexName}, ${valueName}] of ${iterable}.entries()) {`);
        }
        writer.level++;
        this.statements(node.body, scope, writer);
        writer.level--;
        writer.line("}");
        return;
      }

      default:
        throw new KalmError(`Cannot generate code for statement type "${node.type}".`, node.line);
    }
  }

  function(functionNode, nameOverride = null) {
    const scope = new Scope(this.stateNames);
    for (const param of functionNode.params) scope.declare(param);
    for (const name of collectLocalNames(functionNode.body)) scope.declare(name);

    const body = this.statementsToText(functionNode.body, scope, 1);
    const functionName = nameOverride || functionNode.name;
    return `function ${functionName}(${functionNode.params.join(", ")}) {\n${body}\n}`;
  }

  stateObject() {
    if (!this.program.state.length) return "{}";

    // Declare state values in order so later initializers can safely reference
    // earlier ones without needing the reactive proxy before it exists.
    const declarations = this.program.state.map((item) => {
      return `  const ${item.name} = ${this.expr(item.value, this.initializerScope)};`;
    });
    const properties = this.program.state.map((item) => {
      return `  ${JSON.stringify(item.name)}: ${item.name}`;
    });

    return `(() => {\n${declarations.join("\n")}\n  return {\n${properties.join(",\n")}\n  };\n})()`;
  }

  /* --------------------------------- view -------------------------------- */

  attributeValue(value, scope) {
    if (!value) return "true";
    if (value.kind === "boolean") return "true";
    if (value.kind === "string") return this.string(value.raw, scope);
    if (value.kind === "expression") return this.expr(value.node, scope);
    return "null";
  }

  staticAttribute(element, name) {
    const attribute = element.attributes.find((item) => item.name === name);
    if (!attribute || attribute.value.kind !== "string") return null;
    return decodeString(attribute.value.raw);
  }

  view(node, scope = this.rootScope) {
    switch (node.type) {
      case "view-text":
        return this.string(node.raw, scope);

      case "view-if": {
        const condition = this.expr(node.condition, scope);
        const thenChildren = node.consequent.map((child) => this.view(child, scope)).join(", ");
        const elseChildren = node.alternate
          ? node.alternate.map((child) => this.view(child, scope)).join(", ")
          : "";
        return `Dew.when(${condition}, () => [${thenChildren}], () => [${elseChildren}])`;
      }

      case "view-for": {
        const loopScope = scope.child();
        for (const name of node.names) loopScope.declare(name);
        const iterable = this.expr(node.iterable, scope);
        const params = node.names.join(", ");
        const children = node.children.map((child) => this.view(child, loopScope)).join(", ");
        return `Dew.each(${iterable}, (${params}) => [${children}])`;
      }

      case "element":
        return this.element(node, scope);

      default:
        throw new KalmError(`Cannot generate code for view node "${node.type}".`, node.line);
    }
  }

  element(node, scope) {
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
        classParts.push(this.attributeValue(attribute.value, scope));
        continue;
      }

      if (attribute.name === "bind") {
        if (attribute.value.kind !== "expression") {
          throw new KalmError("bind needs a state variable, for example: bind=draft", node.line);
        }

        const target = this.expr(attribute.value.node, scope);
        const inputType = this.staticAttribute(node, "type");

        if (inputType === "checkbox") {
          properties.set("checked", target);
          addEventChunk("change", `${target} = event.target.checked;`);
        } else if (node.tag === "select") {
          properties.set("value", target);
          addEventChunk("change", `${target} = event.target.value;`);
        } else {
          properties.set("value", target);
          addEventChunk("input", `${target} = event.target.value;`);
        }
        continue;
      }

      const value = this.attributeValue(attribute.value, scope);
      properties.set(attribute.name, value);
    }

    for (const event of node.events) {
      const handlerScope = scope.child();
      handlerScope.declare("event");
      const body = this.statementsToText(event.statements, handlerScope, 3);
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
    for (const text of node.texts) children.push(this.string(text.raw, scope));
    for (const child of node.children) children.push(this.view(child, scope));

    return `Dew.h(${JSON.stringify(node.tag)}, {${propertyText}}, [${children.join(", ")}])`;
  }

  renderFunction() {
    const body = this.program.view.map((node) => this.view(node, this.rootScope)).join(",\n");
    return `function render() {\n  return [\n${body ? `    ${body}` : ""}\n  ];\n}`;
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
    const wasmBytes = generateWasm(fastFunctions);

    let wasmSetup = "";
    if (wasmBytes.length) {
      const byteList = Array.from(wasmBytes).join(", ");
      const fallbacks = fastFunctions
        .map((fn) => this.function(fn, `__kalmJs_${fn.name}`))
        .join("\n\n");
      const wrappers = fastFunctions.map((fn) => this.fastWrapper(fn)).join("\n\n");

      wasmSetup = `const __kalmWasmBytes = new Uint8Array([${byteList}]);
let __kalmWasmExports = null;
try {
  __kalmWasmExports = new WebAssembly.Instance(new WebAssembly.Module(__kalmWasmBytes), {}).exports;
} catch (__kalmWasmError) {
  console.warn("Kalm WebAssembly unavailable; using JavaScript fallback.", __kalmWasmError);
}

${fallbacks}

${wrappers}

`;
    }

    const functions = normalFunctions.map((fn) => this.function(fn)).join("\n\n");
    const render = this.renderFunction();
    const functionExports = this.program.functions.map((fn) => `${fn.name}: ${fn.name}`).join(", ");

    return `"use strict";

const Dew = (${runtimeSource})();
const __kalmApp = Dew.create(render);
const S = __kalmApp.state(${state});

${wasmSetup}${functions}

${render}

__kalmApp.mount(${JSON.stringify(target)});
if (typeof window !== "undefined") {
  window.__kalm = {
    S: S,
    app: __kalmApp,
    render: render,
    functions: { ${functionExports} }
  };
}
`;
  }
}

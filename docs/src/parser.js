import fs from "node:fs";
import path from "node:path";
import { KalmError } from "./errors.js";
import { decodeString, isCommentLine, readQuotedString, tokenizeExpression } from "./lexer.js";

const JAVASCRIPT_RESERVED = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default",
  "delete", "do", "else", "export", "extends", "false", "finally", "for",
  "function", "if", "import", "in", "instanceof", "let", "new", "null",
  "return", "super", "switch", "this", "throw", "true", "try", "typeof",
  "var", "void", "while", "with", "yield", "enum", "await", "async", "static",
  "undefined", "NaN", "Infinity", "implements", "interface", "package",
  "private", "protected", "public", "eval", "arguments",
]);

// Names owned by the generated runtime. User bindings with these names would
// shadow the generated state object, application handle, or helper functions.
const KALM_RUNTIME_RESERVED = new Set(["S", "Dew", "__kalmApp", "__dewRaw"]);

function assertBindingName(name, line, kind = "name") {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
    throw new KalmError(`"${name}" is not a valid ${kind}.`, line);
  }
  if (
    JAVASCRIPT_RESERVED.has(name) ||
    KALM_RUNTIME_RESERVED.has(name) ||
    name.startsWith("__kalm")
  ) {
    throw new KalmError(
      `"${name}" is reserved and cannot be used as a ${kind}.`,
      line,
      "Try a different name, for example countValue, itemIndex, or appState."
    );
  }
}

// Supported static type annotations for let/state declarations, function
// parameters, and function return types.
const KALM_TYPES = new Set(["number", "string", "boolean"]);

function parseTypeAnnotation(text, line) {
  const match = /^([A-Za-z_$][\w$]*)\s*:\s*(\w+)$/.exec(text.trim());
  if (!match) {
    throw new KalmError(`Expected "name: type", for example: count: number = 0`, line);
  }
  const name = match[1];
  const type = match[2];
  if (!KALM_TYPES.has(type)) {
    throw new KalmError(`Unknown type "${type}". Supported types: number, string, boolean.`, line);
  }
  assertBindingName(name, line, "variable name");
  return { name, type };
}

// Collect every `return` statement in a statement list, including nested
// blocks (if/while/for bodies).
function collectReturnStatements(statements, out) {
  for (const statement of statements || []) {
    if (!statement || typeof statement !== "object") continue;
    if (statement.type === "return") out.push(statement);
    for (const key of ["body", "consequent", "alternate"]) {
      if (Array.isArray(statement[key])) collectReturnStatements(statement[key], out);
    }
  }
}

function checkTypeValue(valueNode, type, line) {
  if (!valueNode) return;
  if (valueNode.type === "number" && type !== "number") {
    throw new KalmError(`A number cannot be assigned to "${type}".`, line);
  }
  if (valueNode.type === "string" && type !== "string") {
    throw new KalmError(`A string cannot be assigned to "${type}".`, line);
  }
  if (valueNode.type === "boolean" && type !== "boolean") {
    throw new KalmError(`A boolean cannot be assigned to "${type}".`, line);
  }
}

/* -------------------------------------------------------------------------- */
/* Indentation tree                                                           */
/* -------------------------------------------------------------------------- */

export function buildIndentTree(source) {
  const root = { indent: -1, text: "", line: 0, children: [] };
  const stack = [root];
  const lines = String(source ?? "").split(/\r?\n/);

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const expanded = rawLine.replace(/\t/g, "  ");
    if (!expanded.trim()) return;
    if (isCommentLine(expanded)) return;

    const indentMatch = expanded.match(/^ */);
    const indent = indentMatch ? indentMatch[0].length : 0;
    const text = expanded.trim();

    while (stack[stack.length - 1].indent >= indent) stack.pop();

    const node = { indent, text, line: lineNumber, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });

  return root.children;
}

/* -------------------------------------------------------------------------- */
/* Expression parser                                                          */
/* -------------------------------------------------------------------------- */

class ExpressionParser {
  constructor(input, line = null) {
    this.input = input;
    this.line = line;
    this.tokens = tokenizeExpression(input, line);
    this.pos = 0;
  }

  error(message, hint) {
    throw new KalmError(message, this.line, hint);
  }

  make(node) {
    return { ...node, line: this.line };
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  next() {
    const token = this.peek();
    if (token.type !== "eof") this.pos++;
    return token;
  }

  is(value) {
    const token = this.peek();
    if (token.value !== value) return false;

    // A decoded string such as "-" must not be treated as the minus operator.
    if (/^[A-Za-z_$][\w$]*$/.test(value)) return token.type === "identifier";
    return token.type === "op";
  }

  consume(value) {
    if (!this.is(value)) {
      this.error(`Expected "${value}" but found "${this.peek().value || "end of line"}".`);
    }
    return this.next();
  }

  atEnd() {
    return this.peek().type === "eof";
  }

  parse() {
    const node = this.parseTernary();
    if (!this.atEnd()) {
      this.error(`Unexpected "${this.peek().value}" after expression.`);
    }
    return node;
  }

  parseTernary() {
    const test = this.parseOr();
    if (this.is("?")) {
      this.next();
      const consequent = this.parseTernary();
      this.consume(":");
      const alternate = this.parseTernary();
      return this.make({ type: "ternary", test, consequent, alternate });
    }
    return test;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.is("||") || this.is("or")) {
      const operator = this.next().value;
      const right = this.parseAnd();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseAnd() {
    let left = this.parseEquality();
    while (this.is("&&") || this.is("and")) {
      const operator = this.next().value;
      const right = this.parseEquality();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseEquality() {
    let left = this.parseComparison();
    while (this.is("==") || this.is("!=") || this.is("===") || this.is("!==")) {
      const operator = this.next().value;
      const right = this.parseComparison();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseComparison() {
    let left = this.parseAdditive();
    while (this.is("<") || this.is(">") || this.is("<=") || this.is(">=")) {
      const operator = this.next().value;
      const right = this.parseAdditive();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.is("+") || this.is("-")) {
      const operator = this.next().value;
      const right = this.parseMultiplicative();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.is("*") || this.is("/") || this.is("%")) {
      const operator = this.next().value;
      const right = this.parseUnary();
      left = this.make({ type: "binary", operator, left, right });
    }
    return left;
  }

  parseUnary() {
    if (this.is("!") || this.is("-") || this.is("+") || this.is("not")) {
      const operator = this.next().value;
      const argument = this.parseUnary();
      return this.make({ type: "unary", operator, argument });
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let node = this.parsePrimary();

    while (true) {
      if (this.is(".")) {
        this.next();
        const property = this.next();
        if (property.type !== "identifier") {
          this.error("Expected a property name after '.'.");
        }
        node = this.make({
          type: "member",
          object: node,
          property: { type: "identifier", value: property.value },
          computed: false,
        });
      } else if (this.is("[")) {
        this.next();
        const index = this.parseTernary();
        this.consume("]");
        node = this.make({ type: "member", object: node, property: index, computed: true });
      } else if (this.is("(")) {
        this.next();
        const args = [];
        if (!this.is(")")) {
          do {
            if (this.is(")")) break;
            args.push(this.parseTernary());
          } while (this.is(",") && this.next());
        }
        this.consume(")");
        node = this.make({ type: "call", callee: node, args });
      } else {
        break;
      }
    }

    return node;
  }

  parsePrimary() {
    const token = this.peek();

    if (token.type === "number") {
      this.next();
      return this.make({ type: "number", value: token.value });
    }

    if (token.type === "string") {
      this.next();
      return this.make({ type: "string", raw: token.raw, value: token.value });
    }

    if (token.type === "identifier") {
      this.next();
      if (token.value === "true") return this.make({ type: "boolean", value: true });
      if (token.value === "false") return this.make({ type: "boolean", value: false });
      if (token.value === "null") return this.make({ type: "null" });
      return this.make({ type: "identifier", value: token.value });
    }

    if (this.is("[")) {
      this.next();
      const elements = [];
      if (!this.is("]")) {
        do {
          if (this.is("]")) break;
          elements.push(this.parseTernary());
        } while (this.is(",") && this.next());
      }
      this.consume("]");
      return this.make({ type: "array", elements });
    }

    if (this.is("{")) {
      this.next();
      const properties = [];
      if (!this.is("}")) {
        do {
          if (this.is("}")) break;
          let key;
          if (this.peek().type === "string") {
            key = this.next();
            key = { type: "string", raw: key.raw, value: key.value };
          } else {
            const keyToken = this.next();
            if (keyToken.type !== "identifier" && keyToken.type !== "number") {
              this.error("Expected an object key.");
            }
            key = { type: keyToken.type === "number" ? "number" : "identifier", value: keyToken.value, raw: keyToken.raw };
          }
          this.consume(":");
          const value = this.parseTernary();
          properties.push({ key, value });
        } while (this.is(",") && this.next());
      }
      this.consume("}");
      return this.make({ type: "object", properties });
    }

    if (this.is("(")) {
      this.next();
      const node = this.parseTernary();
      this.consume(")");
      return node;
    }

    this.error(`Expected a value but found "${token.value || "end of line"}".`);
  }
}

export function parseExpression(input, line = null) {
  return new ExpressionParser(input, line).parse();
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

// Parse the {...} expressions embedded in a quoted string. Returns null when
// the string has no interpolation, otherwise a list of text and expression
// parts that both the resolver and code generator can reuse.
export function parseStringTemplate(raw, line = null) {
  if (typeof raw !== "string" || raw.length < 2) return null;

  const content = raw.slice(1, -1);
  const parts = [];
  let text = "";
  let found = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];

    if (ch === "\\") {
      const next = content[i + 1];
      if (next === "u") {
        let valid = false;
        if (content[i + 2] === "{") {
          const close = content.indexOf("}", i + 3);
          valid = close !== -1 && /^[0-9a-fA-F]{4,}$/.test(content.slice(i + 3, close));
        } else {
          valid = /^[0-9a-fA-F]{4}$/.test(content.slice(i + 2, i + 6));
        }
        if (!valid) throw new KalmError('Invalid escape sequence "\\u" in string.', line);
      } else if (next === "x") {
        if (!/^[0-9a-fA-F]{2}$/.test(content.slice(i + 2, i + 4))) {
          throw new KalmError('Invalid escape sequence "\\x" in string.', line);
        }
      }
      text += ch + (content[i + 1] || "");
      i++;
      continue;
    }

    if (ch === "`") {
      text += "\\`";
      continue;
    }

    if (ch === "$" && content[i + 1] === "{") {
      text += "\\${";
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
        throw new KalmError("A string interpolation is missing its closing }.", line);
      }

      const expressionText = unescapeInterpolation(content.slice(i + 1, end));
      const expression = parseExpression(expressionText, line);
      if (text) {
        parts.push({ type: "text", value: text });
        text = "";
      }
      parts.push({ type: "expression", node: expression });
      found = true;
      i = end;
      continue;
    }

    text += ch;
  }

  if (!found) return null;
  if (text) parts.push({ type: "text", value: text });
  return parts;
}

/* -------------------------------------------------------------------------- */
/* Statements                                                                 */
/* -------------------------------------------------------------------------- */

export function findAssignmentOperator(input) {
  let depth = 0;
  let quote = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth--;

    if (depth !== 0) continue;

    if ((ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") && input[i + 1] === "=") {
      return { op: ch + "=", index: i, left: input.slice(0, i), right: input.slice(i + 2) };
    }

    if (ch === "=" && input[i + 1] !== "=") {
      const previous = input[i - 1] || "";
      if ("=!<>+-*/%".includes(previous)) continue;
      return { op: "=", index: i, left: input.slice(0, i), right: input.slice(i + 1) };
    }
  }

  return null;
}

function assertAssignable(node, line) {
  if (!node || (node.type !== "identifier" && node.type !== "member")) {
    throw new KalmError("The left side of an assignment must be a variable, member, or index.", line);
  }
}

export function parseStatement(input, line = null) {
  const text = String(input ?? "").trim();
  if (!text) throw new KalmError("Empty statement.", line);

  if (/^let\s+/.test(text)) {
    const rest = text.slice(4).trim();
    const equals = findAssignmentOperator(rest);
    if (!equals || equals.op !== "=") {
      throw new KalmError("A let statement needs a name and value, for example: let total = 0", line);
    }
    let name = equals.left.trim();
    let type = null;
    if (/^([A-Za-z_$][\w$]*)\s*:\s*(\w+)$/.test(name)) {
      const annotation = parseTypeAnnotation(name, line);
      name = annotation.name;
      type = annotation.type;
    }
    assertBindingName(name, line, "variable name");
    const value = parseExpression(equals.right, line);
    if (type) checkTypeValue(value, type, line);
    return {
      type: "let",
      name,
      value,
      line,
      annotation: type,
    };
  }

  if (/^return(\s|$)/.test(text)) {
    const rest = text.slice(6).trim();
    return { type: "return", argument: rest ? parseExpression(rest, line) : null, line };
  }

  if (text === "break") return { type: "break", line };
  if (text === "continue") return { type: "continue", line };

  const assignment = findAssignmentOperator(text);
  if (assignment) {
    const target = parseExpression(assignment.left, line);
    assertAssignable(target, line);
    return {
      type: "assign",
      op: assignment.op,
      target,
      value: parseExpression(assignment.right, line),
      line,
    };
  }

  return { type: "expression", expression: parseExpression(text, line), line };
}

export function parseInlineStatements(input, line = null) {
  const text = String(input ?? "").trim();
  if (!text) return [];

  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth--;

    if (ch === ";" && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean).map((part) => parseStatement(part, line));
}

function parseForHeader(text, line) {
  const match = /^for\s+(.+?)\s+in\s+(.+)$/.exec(text);
  if (!match) {
    throw new KalmError('A for loop should look like: for item in items', line);
  }

  const pattern = match[1]
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  if (pattern.length < 1 || pattern.length > 2) {
    throw new KalmError("For-loop variables should be one or two names, for example: for item, index in items", line);
  }
  if (pattern.some((name) => !/^[A-Za-z_$][\w$]*$/.test(name))) {
    throw new KalmError(`"${pattern.find((n) => !/^[A-Za-z_$][\w$]*$/.test(n))}" is not a valid variable name.`, line);
  }
  pattern.forEach((name) => assertBindingName(name, line, "for-loop variable"));

  return {
    type: "for",
    names: pattern,
    iterable: parseExpression(match[2], line),
    body: [],
    line,
  };
}

export function parseStatementList(nodes) {
  const statements = [];

  for (let i = 0; i < nodes.length; ) {
    const node = nodes[i];
    const text = node.text;

    if (/^else(\s|$)/.test(text)) {
      throw new KalmError(
        '"else" needs a matching "if" at the same indentation level.',
        node.line,
        "Move the else directly after its if block, or remove it."
      );
    }

    if (/^if(\s|$)/.test(text)) {
      const conditionText = text.replace(/^if\s*/, "").trim();
      const ifNode = {
        type: "if",
        condition: parseExpression(conditionText, node.line),
        consequent: parseStatementList(node.children),
        alternate: null,
        line: node.line,
      };

      i++;
      let current = ifNode;

      while (i < nodes.length && /^else(\s|$)/.test(nodes[i].text)) {
        const elseNode = nodes[i];
        const elseIfMatch = /^else\s+if(\s+|$)(.*)$/.exec(elseNode.text);

        if (elseIfMatch) {
          const nested = {
            type: "if",
            condition: parseExpression(elseIfMatch[2].trim(), elseNode.line),
            consequent: parseStatementList(elseNode.children),
            alternate: null,
            line: elseNode.line,
          };
          current.alternate = [nested];
          current = nested;
        } else if (elseNode.text.trim() === "else") {
          current.alternate = parseStatementList(elseNode.children);
          i++;
          break;
        } else {
          throw new KalmError('Use "else if condition" or a plain "else" line.', elseNode.line);
        }

        i++;
      }

      statements.push(ifNode);
      continue;
    }

    if (/^while(\s|$)/.test(text)) {
      const conditionText = text.replace(/^while\s*/, "").trim();
      statements.push({
        type: "while",
        condition: parseExpression(conditionText, node.line),
        body: parseStatementList(node.children),
        line: node.line,
      });
      i++;
      continue;
    }

    if (/^for(\s|$)/.test(text)) {
      const loop = parseForHeader(text, node.line);
      loop.body = parseStatementList(node.children);
      statements.push(loop);
      i++;
      continue;
    }

    if (node.children.length > 0) {
      throw new KalmError(
        `The line "${text}" cannot have an indented block.`,
        node.line,
        "Only if, else, for, while, function, state, style, and view blocks use indentation."
      );
    }

    statements.push(parseStatement(text, node.line));
    i++;
  }

  return statements;
}

/* -------------------------------------------------------------------------- */
/* View parser                                                                */
/* -------------------------------------------------------------------------- */

function parseSelector(selector, line) {
  let tag = null;
  let i = 0;

  const tagMatch = /^[A-Za-z][\w-]*/.exec(selector);
  if (tagMatch) {
    tag = tagMatch[0];
    i = tag.length;
  }

  const id = null;
  const classes = [];
  let idValue = null;

  while (i < selector.length) {
    const ch = selector[i];

    if (ch === "#" || ch === ".") {
      i++;
      const start = i;
      while (i < selector.length && /[A-Za-z0-9_-]/.test(selector[i])) i++;
      const name = selector.slice(start, i);
      if (!name) throw new KalmError("Missing name in selector.", line);
      if (ch === "#") {
        if (idValue) throw new KalmError("An element can only have one #id.", line);
        idValue = name;
      } else {
        classes.push(name);
      }
      continue;
    }

    throw new KalmError(`Unsupported selector part "${selector}".`, line, "Use tag, #id, and .class, for example: button.primary#save.");
  }

  return { tag: tag || "div", id: idValue, classes };
}

function parseElementLine(node) {
  const line = node.line;
  const match = /^(\S+)(?:\s+(.*))?$/s.exec(node.text);
  if (!match) throw new KalmError("Could not read view element.", line);

  const selectorText = match[1];
  const rest = match[2] || "";
  const selector = parseSelector(selectorText, line);

  const attributes = [];
  const events = [];
  const texts = [];

  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i])) i++;
    if (i >= rest.length) break;

    if (rest[i] === '"' || rest[i] === "'") {
      const string = readQuotedString(rest, i);
      texts.push({ type: "view-text", raw: string.raw, line });
      i = string.end;
      continue;
    }

    if (rest[i] === "@") {
      i++;
      const nameStart = i;
      while (i < rest.length && /[A-Za-z0-9_-]/.test(rest[i])) i++;
      const eventName = rest.slice(nameStart, i);
      if (!eventName) throw new KalmError("Missing event name after @.", line);

      while (i < rest.length && /\s/.test(rest[i])) i++;
      if (rest[i] === "=") {
        i++;
        while (i < rest.length && /\s/.test(rest[i])) i++;
      }

      const action = rest.slice(i).trim();
      if (!action) throw new KalmError(`Event @${eventName} needs an action.`, line);
      events.push({ name: eventName, statements: parseInlineStatements(action, line), line });
      i = rest.length;
      break;
    }

    const nameStart = i;
    while (i < rest.length && !/\s/.test(rest[i]) && rest[i] !== "=") i++;
    const name = rest.slice(nameStart, i);
    if (!name) throw new KalmError("Missing attribute name.", line);

    while (i < rest.length && /\s/.test(rest[i])) i++;

    if (rest[i] === "=") {
      i++;
      while (i < rest.length && /\s/.test(rest[i])) i++;

      if (rest[i] === '"' || rest[i] === "'") {
        const string = readQuotedString(rest, i);
        attributes.push({ name, value: { kind: "string", raw: string.raw } });
        i = string.end;
      } else if (rest[i] === "{") {
        let depth = 0;
        let quote = null;
        const start = i + 1;
        for (; i < rest.length; i++) {
          const ch = rest[i];
          if (quote) {
            if (ch === "\\") i++;
            else if (ch === quote) quote = null;
            continue;
          }
          if (ch === '"' || ch === "'" || ch === "`") quote = ch;
          else if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) {
              const expressionText = rest.slice(start, i);
              attributes.push({ name, value: { kind: "expression", node: parseExpression(expressionText, line) } });
              i++;
              break;
            }
          }
        }
        if (depth !== 0) throw new KalmError("Missing closing } in attribute expression.", line);
      } else {
        const valueStart = i;
        while (i < rest.length && !/\s/.test(rest[i])) i++;
        const rawValue = rest.slice(valueStart, i);
        attributes.push({ name, value: { kind: "expression", node: parseExpression(rawValue, line) } });
      }
    } else {
      attributes.push({ name, value: { kind: "boolean" } });
    }
  }

  return {
    type: "element",
    tag: selector.tag,
    id: selector.id,
    classes: selector.classes,
    attributes,
    events,
    texts,
    children: parseViewList(node.children),
    line,
  };
}

export function parseViewList(nodes) {
  const result = [];

  for (let i = 0; i < nodes.length; ) {
    const node = nodes[i];
    const text = node.text;

    if (/^else(\s|$)/.test(text)) {
      throw new KalmError(
        '"else" needs a matching "if" at the same indentation level.',
        node.line,
        "Move the else directly after its if block, or remove it."
      );
    }

    if (/^if(\s|$)/.test(text)) {
      const ifNode = {
        type: "view-if",
        condition: parseExpression(text.replace(/^if\s*/, "").trim(), node.line),
        consequent: parseViewList(node.children),
        alternate: null,
        line: node.line,
      };

      i++;
      let current = ifNode;

      while (i < nodes.length && /^else(\s|$)/.test(nodes[i].text)) {
        const elseNode = nodes[i];
        const elseIfMatch = /^else\s+if(\s+|$)(.*)$/.exec(elseNode.text);

        if (elseIfMatch) {
          const nested = {
            type: "view-if",
            condition: parseExpression(elseIfMatch[2].trim(), elseNode.line),
            consequent: parseViewList(elseNode.children),
            alternate: null,
            line: elseNode.line,
          };
          current.alternate = [nested];
          current = nested;
        } else if (elseNode.text.trim() === "else") {
          current.alternate = parseViewList(elseNode.children);
          i++;
          break;
        } else {
          throw new KalmError('Use "else if condition" or a plain "else" line.', elseNode.line);
        }

        i++;
      }

      result.push(ifNode);
      continue;
    }

    if (/^for(\s|$)/.test(text)) {
      const match = /^for\s+(.+?)\s+in\s+(.+)$/.exec(text);
      if (!match) throw new KalmError('A view loop should look like: for item in items', node.line);

      const names = match[1].split(",").map((name) => name.trim()).filter(Boolean);
      if (names.length < 1 || names.length > 2) {
        throw new KalmError("Loop variables should be one or two names, for example: for task, index in tasks", node.line);
      }
      if (names.some((name) => !/^[A-Za-z_$][\w$]*$/.test(name))) {
        throw new KalmError(`"${names.find((n) => !/^[A-Za-z_$][\w$]*$/.test(n))}" is not a valid variable name.`, node.line);
      }
      names.forEach((name) => assertBindingName(name, node.line, "for-loop variable"));

      result.push({
        type: "view-for",
        names,
        iterable: parseExpression(match[2], node.line),
        children: parseViewList(node.children),
        line: node.line,
      });
      i++;
      continue;
    }

    if (text.startsWith('"') || text.startsWith("'")) {
      const string = readQuotedString(text, 0);
      const trailing = text.slice(string.end).trim();
      if (trailing) {
        throw new KalmError(`Unexpected text after a view text: "${trailing}"`, node.line);
      }
      result.push({ type: "view-text", raw: string.raw, line: node.line });
      i++;
      continue;
    }

    result.push(parseElementLine(node));
    i++;
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Program                                                                    */
/* -------------------------------------------------------------------------- */

function collectReferencedIdentifiers(node, names = new Set()) {
  if (!node || typeof node !== "object") return names;

  switch (node.type) {
    case "identifier":
      names.add(node.value);
      break;
    case "member":
      collectReferencedIdentifiers(node.object, names);
      if (node.computed) collectReferencedIdentifiers(node.property, names);
      break;
    case "call":
      collectReferencedIdentifiers(node.callee, names);
      for (const arg of node.args) collectReferencedIdentifiers(arg, names);
      break;
    case "array":
      for (const element of node.elements) collectReferencedIdentifiers(element, names);
      break;
    case "object":
      for (const property of node.properties) collectReferencedIdentifiers(property.value, names);
      break;
    case "unary":
      collectReferencedIdentifiers(node.argument, names);
      break;
    case "binary":
      collectReferencedIdentifiers(node.left, names);
      collectReferencedIdentifiers(node.right, names);
      break;
    case "ternary":
      collectReferencedIdentifiers(node.test, names);
      collectReferencedIdentifiers(node.consequent, names);
      collectReferencedIdentifiers(node.alternate, names);
      break;
  }

  return names;
}

function parseStateDeclaration(text, line) {
  const assignment = findAssignmentOperator(text);
  if (!assignment || assignment.op !== "=") {
    throw new KalmError('State should be "name = value", for example: count = 0', line);
  }

  let name = assignment.left.trim();
  let type = null;
  if (/^([A-Za-z_$][\w$]*)\s*:\s*(\w+)$/.test(name)) {
    const annotation = parseTypeAnnotation(name, line);
    name = annotation.name;
    type = annotation.type;
  }
  assertBindingName(name, line, "state name");

  const value = parseExpression(assignment.right, line);
  if (type) checkTypeValue(value, type, line);

  return { name, value, line };
}

function parseFunction(node) {
  const fast = /^fast\s+fn(\s|$)/.test(node.text);
  const header = node.text.replace(/^fast\s+fn\s+/, "").replace(/^fn\s+/, "").trim();
  const nameMatch = /^([A-Za-z_$][\w$]*)\s*/.exec(header);
  if (!nameMatch) throw new KalmError("A function needs a name, for example: fn add(a, b)", node.line);

  const name = nameMatch[1];
  assertBindingName(name, node.line, "function name");
  let parameterText = header.slice(name.length).trim();
  let fnReturnType = null;
  const inParens = parameterText.startsWith("(");

  if (parameterText.startsWith("(")) {
    const close = parameterText.indexOf(")");
    if (close === -1) throw new KalmError("Missing closing ) in function parameters.", node.line);
    let trailing = parameterText.slice(close + 1).trim();
    if (trailing) {
      const arrowMatch = /^->\s*(\w+)$/.exec(trailing);
      if (!arrowMatch) {
        throw new KalmError(
          `Unexpected text after function parameters: "${trailing}".`,
          node.line,
          "Put each statement on its own indented line below the function header."
        );
      }
      const returnType = arrowMatch[1];
      if (!KALM_TYPES.has(returnType)) {
        throw new KalmError(`Unknown type "${returnType}". Supported types: number, string, boolean.`, node.line);
      }
      fnReturnType = returnType;
    }
    parameterText = parameterText.slice(1, close);
  }

  const params = [];
  const paramTypes = [];
  const paramParts = inParens ? parameterText.split(",") : parameterText.split(/\s+/);
  for (const part of paramParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const paramMatch = /^([A-Za-z_$][\w$]*)\s*:\s*(\w+)$/.exec(trimmed);
    if (paramMatch) {
      if (!KALM_TYPES.has(paramMatch[2])) {
        throw new KalmError(`Unknown type "${paramMatch[2]}". Supported types: number, string, boolean.`, node.line);
      }
      params.push(paramMatch[1]);
      paramTypes.push({ name: paramMatch[1], type: paramMatch[2] });
    } else {
      if (/\s/.test(trimmed)) {
        throw new KalmError(`Unexpected parameter "${trimmed}".`, node.line);
      }
      params.push(trimmed);
    }
  }

  const seenParams = new Set();
  for (const param of params) {
    assertBindingName(param, node.line, "parameter name");
    if (seenParams.has(param)) {
      throw new KalmError(`Parameter "${param}" is declared more than once in "${name}".`, node.line);
    }
    seenParams.add(param);
  }

  const body = parseStatementList(node.children);
  if (fnReturnType) {
    const returns = [];
    collectReturnStatements(body, returns);
    for (const statement of returns) {
      if (statement.argument) checkTypeValue(statement.argument, fnReturnType, node.line);
    }
  }

  return {
    type: "function",
    name,
    params,
    paramTypes,
    returnType: fnReturnType,
    body,
    line: node.line,
    fast,
  };
}

export function parseSource(source, options = {}) {
  const filename = options.filename || null;
  const loading = options.loading || new Set();
  const topNodes = buildIndentTree(source);
  const program = {
    title: "Kalm App",
    state: [],
    styles: [],
    view: [],
    functions: [],
  };

  const stateNames = new Set();
  const functionNames = new Set();
  const imports = [];
  const addState = (declaration, line) => {
    if (stateNames.has(declaration.name)) {
      throw new KalmError(`State "${declaration.name}" is declared more than once.`, line);
    }
    stateNames.add(declaration.name);
    program.state.push(declaration);
  };

  for (const node of topNodes) {
    const text = node.text;

    const importMatch = /^import\s+"([^"]+)"$/.exec(text);
    if (importMatch) {
      imports.push(importMatch[1]);
      continue;
    }

    if (/^(app|title)(\s|$)/.test(text)) {
      const rest = text.replace(/^(app|title)\s*/, "").trim();
      if (!rest) throw new KalmError("The app needs a title, for example: app \"My App\"", node.line);
      if (rest.startsWith('"') || rest.startsWith("'")) {
        const string = readQuotedString(rest, 0);
        const trailing = rest.slice(string.end).trim();
        if (trailing) {
          throw new KalmError(`Unexpected text after the app title: "${trailing}"`, node.line);
        }
        program.title = decodeString(string.raw, node.line);
      } else {
        program.title = rest;
      }
      continue;
    }

    if (text === "state" || text.startsWith("state ")) {
      if (text === "state") {
        for (const child of node.children) {
          if (child.children.length) {
            throw new KalmError("State values are written as one name = value line.", child.line);
          }
          addState(parseStateDeclaration(child.text, child.line), child.line);
        }
      } else {
        addState(parseStateDeclaration(text.slice(5).trim(), node.line), node.line);
      }
      continue;
    }

    if (text === "style" || text === "css") {
      program.styles.push(...node.children);
      continue;
    }

    if (text === "view" || text === "page") {
      program.view.push(...parseViewList(node.children));
      continue;
    }

    if (text.startsWith("fn ") || text.startsWith("fast fn ")) {
      const fn = parseFunction(node);
      if (functionNames.has(fn.name)) {
        throw new KalmError(`Function "${fn.name}" is declared more than once.`, node.line);
      }
      functionNames.add(fn.name);
      program.functions.push(fn);
      continue;
    }

    throw new KalmError(
      `I do not understand the top-level line "${text}".`,
      node.line,
      "Top-level blocks are app, state, style, view, and fn."
    );
  }

  // State initializers run in declaration order before the reactive proxy
  // exists. Catch forward/self references here instead of throwing a cryptic
  // JavaScript TDZ error in the generated page.
  const initialized = new Set();
  for (const declaration of program.state) {
    for (const ref of collectReferencedIdentifiers(declaration.value)) {
      if (ref === declaration.name) {
        throw new KalmError(
          `State "${ref}" cannot reference itself during initialization.`,
          declaration.line,
          "Give it an initial value first, then update it in a function."
        );
      }
      if (!initialized.has(ref) && stateNames.has(ref)) {
        throw new KalmError(
          `State "${ref}" is used before it is declared in "${declaration.name}".`,
          declaration.line,
          `Move "${ref}" above "${declaration.name}" so its initializer can read it.`
        );
      }
    }
    initialized.add(declaration.name);
  }

  // Resolve imports after the main program is built. Each imported file is
  // parsed (which recursively resolves its own imports) and its state,
  // view, and function declarations are merged into this program.
  for (const spec of imports) {
    const resolved = filename
      ? path.resolve(path.dirname(filename), spec)
      : path.resolve(spec);

    if (loading.has(resolved)) {
      throw new KalmError(`Circular import of "${spec}".`, null);
    }
    loading.add(resolved);

    let content;
    try {
      content = fs.readFileSync(resolved, "utf8");
    } catch {
      throw new KalmError(`Cannot find imported file "${spec}".`, null);
    }

    const imported = parseSource(content, { filename: resolved, loading });

    for (const declaration of imported.state) {
      if (stateNames.has(declaration.name)) {
        throw new KalmError(`State "${declaration.name}" is declared more than once.`, declaration.line);
      }
      stateNames.add(declaration.name);
      program.state.push(declaration);
    }

    for (const fn of imported.functions) {
      if (functionNames.has(fn.name)) {
        throw new KalmError(`Function "${fn.name}" is declared more than once.`, fn.line);
      }
      functionNames.add(fn.name);
      program.functions.push(fn);
    }

    program.view.push(...imported.view);
    program.styles.push(...imported.styles);
  }

  return program;
}

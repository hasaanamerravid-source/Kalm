import { KalmError } from "./errors.js";

const ID_START = /[A-Za-z_$]/;
const ID_PART = /[A-Za-z0-9_$]/;
const DIGIT = /[0-9]/;

const THREE_CHAR_OPS = new Set(["===", "!==", "..."]);
const TWO_CHAR_OPS = new Set([
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "=>",
]);
const ONE_CHAR_OPS = new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "=",
  "<",
  ">",
  "!",
  "?",
  ":",
  ".",
  ",",
  ";",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
]);

export function decodeString(raw, line = null) {
  if (typeof raw !== "string" || raw.length < 2) return raw;
  const quote = raw[0];
  let out = "";

  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }

    const next = raw[i + 1];
    if (next == null) {
      out += "\\";
      continue;
    }

    switch (next) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "0":
        out += "\0";
        break;
      case "\\": case "'": case '"':
        out += next;
        break;
      case "u": {
        if (raw[i + 2] === "{") {
          const close = raw.indexOf("}", i + 3);
          if (close === -1) {
            throw invalidEscape(line, "\\u{...}");
          }
          const hex = raw.slice(i + 3, close);
          if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 4) {
            throw invalidEscape(line, "\\u{...}");
          }
          out += String.fromCodePoint(parseInt(hex, 16));
          i = close;
          break;
        }
        const hex = raw.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw invalidEscape(line, "\\u");
        }
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
        break;
      }
      case "x": {
        const hex = raw.slice(i + 2, i + 4);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
          throw invalidEscape(line, "\\x");
        }
        out += String.fromCharCode(parseInt(hex, 16));
        i += 3;
        break;
      }
      default:
        throw invalidEscape(line, "\\" + next);
    }
    i++;
  }

  return out;
}

function invalidEscape(line, sequence) {
  return new KalmError(
    `Invalid escape sequence "${sequence}" in string.`,
    line,
    "Use \\n, \\r, \\t, \\b, \\f, \\0, \\\\, or a complete \\\\uXXXX / \\\\xXX sequence."
  );
}

export function readQuotedString(input, start) {
  const quote = input[start];
  if (quote !== '"' && quote !== "'") return null;

  let i = start + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { raw: input.slice(start, i + 1), end: i + 1, quote };
    }
    i++;
  }

  throw new KalmError("Unterminated string.", null, "Add the matching quote at the end of the string.");
}

function isValidNumberLiteral(raw) {
  if (/^0[xX]/.test(raw)) return /^[0-9a-fA-F]+$/.test(raw.slice(2));
  if (raw.startsWith(".")) return /^\.\d+(?:_\d+)*$/.test(raw);
  return /^\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?(?:[eE][+-]?\d+)?$/.test(raw);
}

export function tokenizeExpression(input, line = null) {
  const source = String(input ?? "");
  const tokens = [];
  let i = 0;

  const fail = (message, hint) => {
    throw new KalmError(message, line, hint);
  };

  while (i < source.length) {
    const ch = source[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (DIGIT.test(ch) || (ch === "." && DIGIT.test(source[i + 1] || ""))) {
      const start = i;
      if (ch === "0" && /[xX]/.test(source[i + 1] || "")) {
        i += 2;
        while (/[0-9a-fA-F_]/.test(source[i] || "")) i++;
      } else {
        while (/[0-9_]/.test(source[i] || "")) i++;
        if (source[i] === ".") {
          i++;
          while (/[0-9_]/.test(source[i] || "")) i++;
        }
        if (/[eE]/.test(source[i] || "")) {
          i++;
          if (/[+-]/.test(source[i] || "")) i++;
          while (/[0-9_]/.test(source[i] || "")) i++;
        }
      }

      const raw = source.slice(start, i);
      if (raw === ".") fail("A number must contain digits.");
      if (!isValidNumberLiteral(raw)) {
        fail(`"${raw}" is not a valid number literal.`, line);
      }
      tokens.push({ type: "number", value: raw, line });
      continue;
    }

    if (ch === '"' || ch === "'") {
      const result = readQuotedString(source, i);
      tokens.push({ type: "string", value: decodeString(result.raw, line), raw: result.raw, line });
      i = result.end;
      continue;
    }

    if (ID_START.test(ch)) {
      const start = i;
      while (ID_PART.test(source[i] || "")) i++;
      const value = source.slice(start, i);
      tokens.push({ type: "identifier", value, line });
      continue;
    }

    const three = source.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(three)) {
      tokens.push({ type: "op", value: three, line });
      i += 3;
      continue;
    }

    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: "op", value: two, line });
      i += 2;
      continue;
    }

    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: "op", value: ch, line });
      i++;
      continue;
    }

    fail(`Unexpected character "${ch}".`);
  }

  tokens.push({ type: "eof", value: "", line });
  return tokens;
}

export function isCommentLine(text) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("//")) return true;
  if (trimmed === "#" || /^#\s/.test(trimmed)) return true;
  return false;
}

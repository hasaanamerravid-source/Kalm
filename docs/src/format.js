import { parseSource } from "./parser.js";
import { isCommentLine } from "./lexer.js";

// Format a Kalm source: validate it, then re-indent with two spaces per
// block nesting level. Tokens are preserved; only indentation and blank
// lines are normalized.
export function format(source) {
  // Reject invalid sources early, with the parser's own errors.
  parseSource(source);

  const entries = [];
  for (const raw of String(source).split(/\r?\n/)) {
    const expanded = raw.replace(/\t/g, "  ");
    if (!expanded.trim()) continue;
    if (isCommentLine(expanded)) continue;

    const indentMatch = expanded.match(/^ */);
    const indent = indentMatch ? indentMatch[0].length : 0;
    entries.push({ indent, text: expanded.trim() });
  }

  const out = [];
  const stack = [];

  for (let i = 0; i < entries.length; i++) {
    const { indent, text } = entries[i];

    while (stack.length && stack[stack.length - 1] >= indent) stack.pop();

    out.push("  ".repeat(stack.length) + text);

    // A line owns its children when the next line is indented deeper.
    if (i + 1 < entries.length && entries[i + 1].indent > indent) {
      stack.push(indent);
    }
  }

  return out.join("\n") + "\n";
}

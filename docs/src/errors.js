export class KalmError extends Error {
  constructor(message, line = null, hint = "") {
    super(line == null ? message : `Line ${line}: ${message}`);
    this.name = "KalmError";
    this.line = line;
    this.hint = hint;
  }
}

export function formatError(error, sourceName = "input.kalm") {
  if (!(error instanceof Error)) return String(error);

  const lines = [`${sourceName}: ${error.message}`];

  if (error.line != null && error.source) {
    const sourceLines = String(error.source).split(/\r?\n/);
    const line = sourceLines[error.line - 1];
    if (line != null) {
      lines.push("");
      lines.push(`  ${error.line} | ${line}`);
      lines.push(`      ${" ".repeat(String(error.line).length)}^`);
    }
  }

  if (error.hint) {
    lines.push("");
    lines.push(`Hint: ${error.hint}`);
  }

  return lines.join("\n");
}

import { parseSource } from "./parser.js";
import { resolveProgram } from "./resolver.js";
import { Generator } from "./codegen.js";
import { KalmError } from "./errors.js";
import { KALM_LOGO_SVG } from "./logo.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeInlineScript(source) {
  return source.replace(/<\/script/gi, "<\\/script");
}

function safeInlineStyle(source) {
  return source.replace(/<\/style/gi, "<\\/style");
}

export function compile(source, options = {}) {
  let program;
  let css;
  let javascript;

  try {
    program = resolveProgram(parseSource(source, options));
    const generator = new Generator(program);
    css = generator.css();
    javascript = generator.javascript(options.target || "#app");
  } catch (error) {
    if (error instanceof KalmError) {
      error.source = source;
    }
    throw error;
  }

  const title = program.title || "Kalm App";
  const language = options.language || "en";
  const favicon = `data:image/svg+xml,${encodeURIComponent(KALM_LOGO_SVG)}`;

  const html = `<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="generator" content="Kalm 0.1.0" />
  <link rel="icon" href="${favicon}" type="image/svg+xml" />
  <title>${escapeHtml(title)}</title>
  <style>
${safeInlineStyle(css).trim()}
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
${safeInlineScript(javascript)}
  </script>
</body>
</html>
`;

  return {
    html,
    css,
    js: javascript,
    ast: program,
  };
}

export function check(source) {
  let program;
  try {
    program = resolveProgram(parseSource(source));
  } catch (error) {
    if (error instanceof KalmError) {
      error.source = source;
    }
    throw error;
  }
  return {
    ok: true,
    title: program.title,
    stateCount: program.state.length,
    functionCount: program.functions.length,
    viewCount: program.view.length,
    styleBlockCount: program.styles.length,
  };
}

export { KalmError };

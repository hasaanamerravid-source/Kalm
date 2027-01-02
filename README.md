<p align="center">
  <img src="assets/kalm-mark.svg?v=2" width="120" alt="Kalm logo" />
</p>

# Kalm

**Kalm is a calm, browser-first programming language that compiles one
indentation-based `.kalm` file into a standalone HTML page.**

🌐 **Website:** <https://hasaanamerravid-source.github.io/Kalm/>

## Features

- **One language for HTML, CSS, state, and behavior** — no JSX, class
  components, imports of JS libraries, or build-tool configuration.
- **Indentation-based syntax** — blocks are created by indentation; no
  required braces or semicolons.
- **Reactive state** — mutate state and the view updates automatically.
- **A tiny virtual DOM** — keyed lists, batched updates, delegated events,
  and form-aware patching (checkbox, select, number, and range bindings).
- **Events and two-way binding** — `@event` handlers with the `event`
  object, plus `bind=` for form controls.
- **Multi-file imports** — `import "other.kalm"` loads and merges other
  Kalm files.
- **SVG namespace support** — SVG elements and children render in the SVG
  namespace.
- **Source maps** — the generated JavaScript carries a
  `sourceMappingURL` data URI mapping back to `.kalm` source lines.
- **A formatter** — `format(source)` (see `src/format.js`) re-indents
  `.kalm` sources canonically and is idempotent.
- **Static types** — optional `number`, `string`, and `boolean`
  annotations for state, `let`, parameters, and return values, with
  literal mismatch checks.
- **A standard library** — `abs`, `min`, `max`, `clamp`, `round`, `floor`,
  `ceil`, `len`, `join`, `upper`, `lower`, and `trim` as globals.
- **Optional WebAssembly kernels** — mark a pure numeric function `fast`
  to compile it to WASM, with an automatic JavaScript fallback; `fast`
  functions that use string values run on the JavaScript fallback.
- **Zero runtime dependencies** — the generated app needs no npm, React,
  or CDN.

## Example

```kalm
app "Counter"

state
  count = 0

style
  body
    font-family: system-ui, sans-serif
    background: #0b1020
    color: white
  button
    border: 0
    border-radius: 12px
    padding: 10px 16px
    background: #7cf5ff

view
  main.card
    h1 "Count: {count}"
    button "-" @click count -= 1
    button "+" @click count += 1
    button "Reset" @click reset()

fn reset
  count = 0
```

## Requirements

- Node.js 20 or newer (for the compiler, CLI, tests, and benchmarks).
- A modern browser for running the generated pages (jsdom is used in tests).

## Getting started

```bash
git clone https://github.com/hasaanamerravid-source/Kalm.git
cd Kalm

# Install dev dependencies (jsdom for tests only)
npm install

# Run the playground with live preview
npm run playground
# open http://127.0.0.1:4321/playground/

# Build all examples
npm run build

# Build your own file
node bin/kalm.js build examples/counter.kalm
# open examples/counter.html in a browser

# Check a file without writing output
node bin/kalm.js check examples/tasks.kalm

# Run the compiler, WASM, and browser-runtime tests
npm test

# Verify the docs copies are current
npm run check:docs
```

`npm install` is only needed for the test suite because it uses `jsdom`.
The compiler and the generated websites have no third-party runtime dependencies.

## CLI

```text
kalm build <file.kalm> [options]
kalm check <file.kalm>
kalm playground [--port 4321] [--host 127.0.0.1]
kalm help
```

Build options:

- `-o, --out <file.html>` — output path (default: same path with `.html`).
- `-w, --watch` — rebuild when the source changes.

## Project layout

```text
editors/vscode/          VS Code syntax extension and snippets
bin/kalm.js              CLI: build, check, playground
src/lexer.js             Expression tokenizer and string handling
src/parser.js            Indentation tree, expressions, statements, views,
                         imports, type annotations, and param/return types
src/codegen.js           CSS and JavaScript generation
src/resolver.js          Name resolution and validation pass
src/runtime.js           Embedded reactive virtual-DOM runtime
src/wasm.js              Fast-function WebAssembly backend
src/sourcemap.js         Source map generation for emitted JavaScript
src/stdlib.js            Kalm standard library emitted into generated pages
src/format.js            Kalm formatter (format(source))
src/compiler.js          Public compile()/check() API and HTML wrapper
playground/              Browser editor and live preview
assets/                  Logo and brand assets
examples/                Counter, tasks, calculator, and WASM Fibonacci examples
bench/                   CPU benchmark and Rust reference
test/                    Compiler, WASM, source maps, formatter, imports,
                         stdlib, types, and jsdom browser-runtime tests
SYNTAX.md                Full syntax reference
PERFORMANCE.md           Performance model and honest Rust comparison
```

## How it works

```text
source.kalm
    │
    ├─ indentation parser ── AST
    │                         ├─ CSS generator ── <style>
    │                         └─ JS generator  ── reactive state + vdom render
    │
    └─ runtime embedded ──────────────────────── <script>
                                                  │
                                                  └─ index.html
```

The generated runtime is intentionally small:

- state is wrapped in a recursive `Proxy`;
- mutations schedule one microtask render;
- the view is rendered to plain vnodes;
- a compact keyed diff patches the real DOM;
- input values and checkboxes are reconciled without resetting the caret.

## Example apps

- [`examples/counter.kalm`](examples/counter.kalm) — state, events,
  interpolation, and styling.
- [`examples/tasks.kalm`](examples/tasks.kalm) — arrays, objects, loops,
  conditionals, forms, bindings, and filtering.
- [`examples/calculator.kalm`](examples/calculator.kalm) — functions,
  branches, strings, numbers, and a CSS grid keypad.
- [`examples/fibonacci.kalm`](examples/fibonacci.kalm) — recursive kernel
  compiled from Kalm to WebAssembly.

Prebuilt HTML versions are included beside them.

## Using the compiler from JavaScript

```js
import { compile } from "./src/compiler.js";

const source = `
app "Hi"
view
  h1 "Hello"
`;

const { html, css, js, ast } = compile(source);
```

## Performance and the Rust question

Kalm 0.1 has a small reactive JavaScript runtime for UI and an experimental
`fast fn` subset that compiles pure numeric functions to WebAssembly;
`fast` functions that use string values run on the JavaScript fallback.

It would still be misleading to claim that every Kalm program is automatically
as fast as optimized Rust. For browser UI work, the DOM, CSS layout, painting,
and network usually dominate. For CPU-heavy code, the WASM path closes much of
the gap while keeping the same simple syntax. A recursive Fibonacci benchmark
in this repository measured the Kalm WASM kernel at roughly twice the speed of
the equivalent JavaScript in Node, while optimized native Rust was still about
twice as fast as the WASM kernel on that particular test.

See [`PERFORMANCE.md`](PERFORMANCE.md) for the exact benchmark commands,
representative numbers, limitations, and optimization roadmap.

## Status

Kalm is a working prototype and learning project. The syntax and generated
output are tested, but the language is not yet production-ready. The current
focus is clarity, a complete edit→compile→run loop, and a small readable
codebase.

Still open limits (see [`SYNTAX.md`](SYNTAX.md)):

- WASM support outside the pure numeric `fast fn` subset.

GitHub Linguist does not know Kalm yet, so `.gitattributes` maps `.kalm` files to
Python for GitHub language statistics and basic highlighting. Generated example
HTML files are marked as generated so they do not skew the language bar.

## VS Code extension

A basic Kalm extension lives in [`editors/vscode`](editors/vscode) and provides:

- `.kalm` language registration
- TextMate syntax highlighting
- indentation folding and `//` comment toggling
- Kalm snippets for apps, state, views, functions, loops, and events
- a Kalm file icon

Install it from this checkout with a symlink:

```bash
ln -s "$PWD/editors/vscode" ~/.vscode/extensions/kalm-lang-0.1.0
```

Or package and install a `.vsix`:

```bash
cd editors/vscode
npx @vscode/vsce package --no-dependencies
code --install-extension kalm-lang-0.1.1.vsix
```

## License

MIT

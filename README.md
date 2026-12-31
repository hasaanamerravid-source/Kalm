<p align="center">
  <img src="assets/kalm-mark.svg?v=2" width="104" alt="Kalm logo" />
</p>

# Kalm

**Kalm is a tiny, calm, browser-first programming language.**

🌐 **Website:** <https://hasaanamerravid-source.github.io/Kalm/>

It puts structure, styling, reactive state, and behavior in one readable
`.kalm` file and compiles to a single standalone HTML file. The syntax is
indentation-based like Python, but it is smaller and aimed directly at browsers:
there are no imports, JSX, class components, or build-tool configuration for a
basic app.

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

## What you get

- **One language for HTML, CSS, and behavior** — no separate JSX or template syntax.
- **Extremely small syntax** — indentation blocks, no required semicolons or braces.
- **Reactive state** — mutate state and the view updates automatically.
- **A tiny virtual DOM** — keyed lists, batched updates, delegated events, and form-aware patching.
- **Optional WebAssembly kernels** — mark a pure numeric function `fast` to compile it to WASM, with an automatic JavaScript fallback.
- **Real browser output** — the compiler emits one HTML file containing CSS, JS, and optional WASM.
- **A live playground** — edit Kalm and see the compiled app in a sandboxed iframe.
- **A CLI** — build, check, and serve from the terminal.
- **Zero runtime dependencies** — the generated app does not need npm, React, or a CDN.

## Try it now

Requirements: Node.js 20 or newer.

```bash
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

# Run compiler and browser-runtime tests
npm install
npm test
```

`npm install` is only needed for the test suite because it uses `jsdom`. The
compiler and generated websites have no third-party runtime dependencies.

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
code --install-extension kalm-lang-0.1.0.vsix
```

## Project layout

```text
editors/vscode/          VS Code syntax extension and snippets
bin/kalm.js              CLI: build, check, playground
src/lexer.js             Expression tokenizer and string handling
src/parser.js            Indentation tree, expressions, statements, views
src/codegen.js           CSS and JavaScript generation
src/wasm.js              Experimental fast-function WebAssembly backend
src/runtime.js           Embedded reactive virtual-DOM runtime
src/compiler.js          Public compile() API and HTML wrapper
playground/              Browser editor and live preview
assets/                  Logo and brand assets
examples/                Counter, tasks, calculator, and WASM Fibonacci examples
bench/                   CPU benchmark and Rust reference
test/                    Compiler, WASM, and jsdom browser-runtime tests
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

- [`examples/counter.kalm`](examples/counter.kalm) — state, events, interpolation, and styling.
- [`examples/tasks.kalm`](examples/tasks.kalm) — arrays, objects, loops, conditionals, forms, bindings, and filtering.
- [`examples/calculator.kalm`](examples/calculator.kalm) — functions, branches, strings, numbers, and a CSS grid keypad.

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
`fast fn` subset that compiles pure numeric functions to WebAssembly.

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
focus is clarity, a complete edit→compile→run loop, and a small readable codebase.

GitHub Linguist does not know Kalm yet, so `.gitattributes` maps `.kalm` files to
Python for GitHub language statistics and basic highlighting. Generated example
HTML files are marked as generated so they do not skew the language bar.

## License

MIT

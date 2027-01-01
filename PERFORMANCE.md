# Performance notes

Kalm 0.1 has two execution paths:

1. **Browser UI path:** ordinary Kalm functions and views compile to modern JavaScript with a tiny reactive virtual DOM.
2. **Numeric kernel path:** pure `fast fn` functions compile directly to WebAssembly and are wrapped so the rest of the app can call them normally.

This is an honest prototype performance model. A whole browser app cannot be
guaranteed to run “as fast as Rust” because most UI work is dominated by the
DOM, CSS layout, painting, input, and network. Rust also has a more advanced
optimizer and can target native code. Kalm’s WASM path is intended for the
small CPU-heavy parts where language speed matters.

## Benchmark included

The benchmark is a recursive Fibonacci kernel at `n = 28`, repeated 20 times.
It is intentionally CPU-only; it does **not** measure DOM updates.

Run the JavaScript/WASM benchmark:

```bash
node bench/benchmark.js
```

Run the Rust reference:

```bash
rustc -O bench/fib.rs -o /tmp/kalm-fib-rust
/tmp/kalm-fib-rust
```

One representative run on the development machine gave:

| Implementation | Total for 20 × `fib(28)` | Average per call |
| --- | ---: | ---: |
| Kalm `fast fn` → WebAssembly | ~97–107 ms | ~4.9–5.4 ms |
| Handwritten JavaScript | ~171–186 ms | ~8.6–9.3 ms |
| Rust native (`rustc -O`) | ~49 ms | ~2.47 ms |

These numbers are machine- and runtime-specific. They show that the Kalm WASM
kernel is substantially faster than the equivalent dynamic JavaScript in this
recursive test, while still being slower than fully optimized native Rust.
Browser WASM results will differ from Node and from native Rust.

The generated WASM module for this kernel is only about 92 bytes. The benchmark
uses the exact bytes embedded in the compiled HTML. Generated apps also include
a JavaScript fallback for each fast function, so a strict Content Security
Policy that blocks WASM does not blank the page.

## Why the UI path is still quick

The normal view runtime is deliberately small:

- State changes are batched with `queueMicrotask`; ten synchronous mutations cause one render.
- Lists use keys when provided, allowing stable DOM reuse. Reorders keep the longest increasing subsequence of existing rows and move only the remaining rows.
- The virtual DOM is local to the generated file; there is no framework download or reconciler dependency.
- Common events use root-level delegation, so a list with 1,000 buttons does not create 1,000 browser event listeners.
- Non-delegated events use stable invoker functions; re-renders update the closure instead of removing and re-adding listeners.
- Text and attribute changes touch only the affected DOM nodes.
- Form controls are reconciled carefully so typing does not reset the caret.
- CSS is emitted as static CSS, not CSS-in-JS.

The list-patching benchmark can be run with:

```bash
npm run bench:render
```

It uses jsdom, so it measures virtual-DOM and DOM-tree work, not browser layout,
paint, style recalculation, or real input latency. Run it on an otherwise idle
machine; parallel builds can materially change the numbers.

Keyed reordering previously moved every row after the changed position. It now
keeps the longest increasing subsequence in place and moves only the rest. A
rotation of 1,000 keyed rows by one position, repeated 10 times in jsdom,
measured on an Intel Core i3-2350M (Linux 6.12.118 x86_64) with Node v24.23.0
and jsdom 26.1.0:

| Reorder strategy | `insertBefore` calls | Total time | Average per update |
| --- | ---: | ---: | ---: |
| Previous move-every-row loop | 9,990 | 3,691.3 ms | 369.13 ms |
| Longest-increasing-subsequence pass | 10 | 205.6 ms | 20.56 ms |

The generated JavaScript embeds the same runtime logic, so browser DOM
reordering benefits from the reduced move count as well.

For forms, dashboards, todo apps, calculators, and landing pages, DOM/layout
costs usually exceed the cost of the small JavaScript runtime.

## Current WASM subset

`fast fn` supports:

- numeric parameters and locals,
- `let`, assignment, and compound assignment,
- `+ - * /`,
- numeric comparisons,
- `if / else`,
- `while`,
- recursion and calls between fast functions,
- numeric return values.

It does not yet support strings, arrays, objects, state, DOM APIs, or `for...of`.
Those remain in ordinary JavaScript-compiled functions.

## Roadmap for closing the Rust gap

The compiler is structured so performance work can be added without changing
the language’s simple syntax:

1. Optional type inference and integer/float specialization.
2. More WASM opcodes and built-in functions.
3. Constant folding and simple inlining.
4. A keyed list compiler that avoids virtual nodes for static views.
5. Optional static HTML output for the first paint.
6. Larger benchmarks for list updates, forms, and animations.

## How to measure a real Kalm app

1. Run `npm run playground`.
2. Open the browser developer tools.
3. Use the Performance tab while typing, filtering, or clicking.
4. For CPU kernels, mark a function `fast` and compare it with the ordinary version.
5. For list performance, always provide `key=item.id` on loop roots.

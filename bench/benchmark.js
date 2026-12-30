import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { compile } from "../src/compiler.js";
import { parseSource } from "../src/parser.js";
import { generateWasm } from "../src/wasm.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "fib.kalm"), "utf8");

const compileStart = performance.now();
const compiled = compile(source);
const compileMs = performance.now() - compileStart;

const program = parseSource(source);
const wasmBytes = generateWasm(program.functions.filter((fn) => fn.fast));
if (!WebAssembly.validate(wasmBytes)) {
  throw new Error("Generated Kalm WASM did not validate.");
}
const wasmFib = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {}).exports.fib;

function javascriptFib(n) {
  if (n < 2) return n;
  return javascriptFib(n - 1) + javascriptFib(n - 2);
}

function measure(label, fn, n, iterations) {
  let sink = 0;

  for (let i = 0; i < 3; i++) sink += fn(18);

  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    sink += fn(n);
  }
  const totalMs = performance.now() - start;

  if (sink === -1) console.error("unreachable");

  return {
    label,
    n,
    iterations,
    totalMs: Number(totalMs.toFixed(2)),
    averageMs: Number((totalMs / iterations).toFixed(3)),
    callsPerSecond: Math.round((iterations / totalMs) * 1000),
  };
}

const n = Number(process.env.KALM_BENCH_N || 28);
const iterations = Number(process.env.KALM_BENCH_ITERATIONS || 20);

const results = [
  measure("Kalm fast → WebAssembly", wasmFib, n, iterations),
  measure("Handwritten JavaScript", javascriptFib, n, iterations),
];

console.log(
  JSON.stringify(
    {
      note: "Pure recursive fib(28) x20 in Node. DOM/layout excluded. The WASM bytes are the same bytes embedded in the HTML output.",
      compileMs: Number(compileMs.toFixed(2)),
      wasmBytes: wasmBytes.length,
      generatedHtmlBytes: Buffer.byteLength(compiled.html),
      results,
    },
    null,
    2
  )
);

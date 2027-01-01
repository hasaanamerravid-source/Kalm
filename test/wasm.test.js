import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSource } from "../src/parser.js";
import { generateWasm } from "../src/wasm.js";
import { compile } from "../src/compiler.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const example = (name) => fs.readFileSync(path.join(here, "..", "examples", name), "utf8");

function wasmExports(source) {
  const program = parseSource(source);
  const bytes = generateWasm(program.functions.filter((fn) => fn.fast));
  assert.equal(WebAssembly.validate(bytes), true);
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
}

test("fast recursive functions compile to valid WebAssembly", () => {
  const exports = wasmExports(`
app "W"
fast fn fib(n)
  if n < 2
    return n
  return fib(n - 1) + fib(n - 2)
`);

  assert.equal(exports.fib(10), 55);
  assert.equal(exports.fib(20), 6765);
});

test("fast while loops and compound assignment compile", () => {
  const exports = wasmExports(`
app "W"
fast fn sum(n)
  let total = 0
  let i = 1
  while i <= n
    total += i
    i += 1
  return total
`);

  assert.equal(exports.sum(100), 5050);
});

test("block-scoped fast locals can shadow parameters safely", () => {
  const exports = wasmExports(`
app "W"
fast fn f(x)
  let sum = 0
  if x > 0
    let x = 10
    sum = sum + x
  sum = sum + x
  return sum
`);

  assert.equal(exports.f(5), 15);
});

test("duplicate fast locals in one block are rejected", () => {
  assert.throws(
    () =>
      wasmExports(`
app "W"
fast fn f()
  let x = 1
  let x = 2
  return x
`),
    /already declared/
  );
});

test("fast ternaries, break, and continue compile", () => {
  const exports = wasmExports(`
app "W"
fast fn abs(n)
  return n < 0 ? 0 - n : n
fast fn skip(n)
  let total = 0
  let i = 0
  while i < n
    i += 1
    if i == 2
      continue
    total += i
  return total
`);

  assert.equal(exports.abs(-9), 9);
  assert.equal(exports.skip(5), 13);
});

test("fast functions are embedded and wrapped in generated JavaScript", () => {
  const result = compile(example("fibonacci.kalm"));

  assert.match(result.js, /new WebAssembly\.Module\(__kalmWasmBytes\)/);
  assert.match(result.js, /try \{/);
  assert.match(result.js, /function fib\(n\)/);
  assert.match(result.js, /__kalmWasmExports\.fib\(n\)/);
  assert.match(result.js, /function __kalmJs_fib\(n\)/);
  assert.match(result.js, /return __kalmJs_fib\(n\)/);
  assert.match(result.html, /<title>Kalm Fast Fibonacci<\/title>/);
});

test("fast unary minus and plus coerce boolean operands to f64", () => {
  const exports = wasmExports(`
app "W"
fast fn negate(n)
  return -(n > 0)
fast fn plus(n)
  return +(n > 0)
`);

  assert.equal(exports.negate(5), -1);
  assert.equal(exports.negate(-5), -0);
  assert.equal(exports.plus(5), 1);
  assert.equal(exports.plus(-5), 0);
});

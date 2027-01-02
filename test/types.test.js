import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/compiler.js";

test("let with a type annotation rejects mismatched literal values", () => {
  assert.throws(
    () => compile('app "T"\nfn f\n  let x: number = "a"'),
    (error) => /number/.test(error.message)
  );
  assert.throws(
    () => compile('app "T"\nfn f\n  let x: string = 5'),
    (error) => /string/.test(error.message)
  );
  assert.doesNotThrow(() => compile('app "T"\nfn f\n  let x: number = 5'));
  assert.doesNotThrow(() => compile('app "T"\nfn f\n  let x: string = "a"'));
  assert.doesNotThrow(() => compile('app "T"\nfn f\n  let x: boolean = true'));
});

test("state with a type annotation rejects mismatched literal values", () => {
  assert.throws(
    () => compile('app "T"\nstate\n  count: string = 0'),
    (error) => /string/.test(error.message)
  );
  assert.doesNotThrow(() => compile('app "T"\nstate\n  count: number = 0'));
});

test("unknown type names are rejected", () => {
  assert.throws(
    () => compile('app "T"\nstate\n  x: object = 1'),
    (error) => /Unknown type "object"/.test(error.message)
  );
});

test("function parameter and return type annotations are validated", () => {
  assert.doesNotThrow(() => compile('app "T"\nfn f(x: number)\n  return x'));
  assert.doesNotThrow(() => compile('app "T"\nfn f() -> number\n  return 1'));
  assert.throws(
    () => compile('app "T"\nfn f() -> number\n  return "a"'),
    (error) => /number/.test(error.message)
  );
  assert.doesNotThrow(() => compile('app "T"\nfn f(x: string)\n  return x'));
});

test("return type is checked in nested blocks", () => {
  assert.throws(
    () => compile('app "T"\nfn f() -> number\n  if true\n    return "a"\n  return 1'),
    (error) => /number/.test(error.message)
  );
  assert.doesNotThrow(() => compile('app "T"\nfn f() -> number\n  if true\n    return 1\n  return 2'));
});

test("typed parameters are accepted", () => {
  assert.doesNotThrow(() => compile('app "T"\nfn f(x: number)\n  return x + 1'));
  assert.throws(
    () => compile('app "T"\nfn f(x: object)\n  return x'),
    (error) => /Unknown type "object"/.test(error.message)
  );
});

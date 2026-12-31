import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { compile, check } from "../src/compiler.js";
import { parseSource } from "../src/parser.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const example = (name) => fs.readFileSync(path.join(here, "..", "examples", name), "utf8");

test("counter example compiles to a complete HTML document", () => {
  const source = example("counter.kalm");
  const result = compile(source);

  assert.match(result.html, /<!doctype html>/i);
  assert.match(result.html, /<title>Kalm Counter<\/title>/);
  assert.match(result.html, /\.count/);
  assert.match(result.html, /Dew\.h\("div", \{class: \["count"\]\}/);
  assert.match(result.html, /S\.count \+= amount/);
  assert.match(result.html, /__kalmApp\.mount\("#app"\)/);

  // The generated inline script must be syntactically valid JavaScript.
  const script = result.html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
});

test("all examples compile and emit valid script syntax", () => {
  for (const file of ["counter.kalm", "tasks.kalm", "calculator.kalm", "fibonacci.kalm"]) {
    const result = compile(example(file));
    const script = result.html.match(/<script>([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(() => new vm.Script(script), `${file} should emit valid JS`);
    assert.ok(result.html.includes("</html>"));
  }
});

test("generated example HTML is self-contained", () => {
  for (const file of ["counter.kalm", "tasks.kalm", "calculator.kalm", "fibonacci.kalm"]) {
    const html = compile(example(file)).html;
    const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((url) => !url.startsWith("data:") && !url.startsWith("#"));
    assert.deepEqual(references, [], `${file} should not reference external local assets`);
  }
});

test("check reports program shape", () => {
  const stats = check(example("tasks.kalm"));
  assert.equal(stats.ok, true);
  assert.equal(stats.title, "Kalm Tasks");
  assert.equal(stats.stateCount, 4);
  assert.ok(stats.functionCount >= 6);
});

test("strings interpolate state and expressions", () => {
  const result = compile(`
app "T"
state
  name = "Ada"
view
  p "Hello {name + '!'}"
`);
  assert.match(result.js, /Hello \$\{\(S\.name \+ "!"\)\}/);
});

test("view loops and conditionals compile to runtime helpers", () => {
  const result = compile(`
app "T"
state
  items = [1, 2]
  show = true
view
  if show
    ul
      for item, index in items
        li key=item "{index}:{item}"
  else
    p "empty"
`);

  assert.match(result.js, /Dew\.when\(S\.show/);
  assert.match(result.js, /Dew\.each\(S\.items, \(item, index\)/);
  assert.match(result.js, /key: item/);
});

test("functions compile state assignment and local variables", () => {
  const result = compile(`
app "T"
state
  total = 0
fn add(values)
  let sum = 0
  for value in values
    sum += value
  total = sum
`);

  assert.match(result.js, /function add\(values\)/);
  assert.match(result.js, /let sum = 0;/);
  assert.match(result.js, /for \(const value of values\)/);
  assert.match(result.js, /S\.total = sum;/);
});

test("parser rejects unknown top-level lines with a line number", () => {
  assert.throws(
    () => parseSource(`app "X"\n\nbanana\n`),
    (error) => error.line === 3 && /top-level/.test(error.message)
  );
});

test("state initializers can reference earlier state values", () => {
  const result = compile(`
app "T"
state
  base = 2
  total = base * 3
view
  p "{total}"
`);
  assert.match(result.js, /const base = 2;/);
  assert.match(result.js, /const total = \(base \* 3\);/);
  assert.match(result.js, /"total": total/);
});

test("parser rejects duplicate state and function names", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  x = 1\n  x = 2\nview\n  p "x"`),
    /declared more than once/
  );

  assert.throws(
    () => compile(`app "T"\nfn add(a)\n  return a\nfn add(a, b)\n  return a + b`),
    /declared more than once/
  );
});

test("parser rejects duplicate function parameters", () => {
  assert.throws(
    () => compile(`app "T"\nfn add(a, a)\n  return a`),
    /Parameter "a" is declared more than once/
  );
});

test("parser rejects JavaScript and generated-runtime reserved names", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  class = 1\nview\n  p "x"`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nfn class\n  return 1`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nfn f(S)\n  return S`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nfn f\n  let return = 1\n  return return`),
    /reserved/
  );
});

test("parser rejects JavaScript and generated-runtime reserved names in for-loop variables", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nview\n  for class in items\n    p "{class}"`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nfn f\n  for class in items\n    return class`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nfn f\n  for S in items\n    return S`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nfn f\n  for return, index in items\n    return index`),
    /reserved/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nview\n  for 1a in items\n    p "x"`),
    /is not a valid variable name/
  );
});

test("parser rejects malformed assignment targets", () => {
  assert.throws(
    () => compile(`app "X"\nview\n  p "x"\nfn f\n  1 + 2 = 3\n`),
    /left side of an assignment/
  );
});

test("CSS indentation is converted to CSS rules", () => {
  const result = compile(`
app "X"
style
  .card
    color: red
    &:hover
      color: blue
view
  .card "x"
`);

  assert.match(result.css, /\.card \{/);
  assert.match(result.css, /color: red;/);
  assert.match(result.css, /&:hover \{/);
  assert.match(result.css, /color: blue;/);
});

test("CSS comments are not followed by a stray semicolon", () => {
  const result = compile(`
app "X"
style
  body
    /* banner */
    color: red
view
  p "x"
`);

  assert.match(result.css, /  \/\* banner \*\/\n/);
  assert.doesNotMatch(result.css, /\*\/\;/);
  assert.match(result.css, /color: red;/);
});

test("escaped backslash before interpolation still interpolates", () => {
  const result = compile(`
app "T"
state
  name = "Ada"
view
  p "\\\\{name}"
`);

  assert.match(result.js, /`\\\\\$\{S\.name\}`/);
});

test("interpolation handles escaped quotes inside expressions", () => {
  const result = compile(`
app "T"
state
  n = 7
view
  p "{\\"ok\\"}"
  p "{n > 5 ? \\"big\\" : \\"small\\"}"
`);

  assert.match(result.js, /\$\{"ok"\}/);
  assert.match(result.js, /\$\{\(\(S\.n > 5\) \? "big" : "small"\)\}/);
  const script = result.html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
});

test("hyphenated event names are preserved", () => {
  const result = compile(`
app "T"
view
  button "Go" @my-event go()
fn go
  return 1
`);

  assert.match(result.js, /"onMy-event"/);
  const script = result.html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
});

test("parser rejects state initializers that reference later or current state", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  a = b + 1\n  b = 2\nview\n  p "{a}"`),
    (error) => error.line === 3 && /used before it is declared/.test(error.message) && /Move "b"/.test(error.hint)
  );

  assert.throws(
    () => compile(`app "T"\nstate\n  a = a + 1\nview\n  p "{a}"`),
    (error) => error.line === 3 && /cannot reference itself/.test(error.message)
  );

  // References to earlier state and ordinary globals remain valid.
  assert.doesNotThrow(() =>
    compile(`app "T"\nstate\n  base = 2\n  total = Math.round(base * 3)\nview\n  p "{total}"`)
  );
});

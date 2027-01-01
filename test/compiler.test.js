import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { compile, check, KalmError } from "../src/compiler.js";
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

test("resolver rejects unknown variables and functions", () => {
  assert.throws(
    () => compile(`app "T"\nview\n  p "{nope}"`),
    (error) => error.line === 3 && /nope/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nview\n  button "Go" @click missing()`),
    (error) => error.line === 3 && /missing/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nfn f\n  return nope`),
    (error) => error.line === 3 && /nope/.test(error.message)
  );
});

test("resolver rejects break and continue outside loops", () => {
  assert.throws(
    () => compile(`app "T"\nfn f\n  break`),
    (error) => error.line === 3 && /break/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nfn f\n  continue`),
    (error) => error.line === 3 && /continue/.test(error.message)
  );
});

test("parser rejects a stray else inside a function", () => {
  assert.throws(
    () => compile(`app "T"\nfn f\n  else`),
    (error) => error.line === 3 && /else/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nfn f\n  else\n    return 1`),
    (error) => error.line === 3 && /else/.test(error.message)
  );
});

test("parser rejects strict-mode reserved binding names", () => {
  for (const name of ["eval", "arguments", "package"]) {
    assert.throws(
      () => compile(`app "T"\nfn f(${name})\n  return 1`),
      new RegExp(`"${name}" is reserved`),
      `${name} as a parameter`
    );
    assert.throws(
      () => compile(`app "T"\nfn f\n  let ${name} = 1\n  return 1`),
      new RegExp(`"${name}" is reserved`),
      `${name} as a local`
    );
    assert.throws(
      () => compile(`app "T"\nstate\n  ${name} = 1\nview\n  p "x"`),
      new RegExp(`"${name}" is reserved`),
      `${name} as state`
    );
  }
});

test("resolver rejects state initializers that call stateful functions", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  a = compute()\n  b = 2\nview\n  p "{a}"\nfn compute\n  return b + 1`),
    (error) => error.line === 3 && /state|initialized/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  a = 1\n  b = readA()\nview\n  p "{b}"\nfn readA\n  return a`),
    (error) => error.line === 4 && /state|initialized/.test(error.message)
  );

  // Calling a pure function during initialization remains valid.
  const result = compile(`app "T"\nstate\n  base = 2\n  total = double(base)\nview\n  p "{total}"\nfn double(n)\n  return n * 2`);
  assert.match(result.js, /const total = double\(base\);/);
});

test("resolver rejects duplicate locals and loop variables", () => {
  assert.throws(
    () => compile(`app "T"\nfn f\n  let x = 1\n  let x = 2\n  return x`),
    /already declared/
  );
  assert.throws(
    () => compile(`app "T"\nfn f(x)\n  let x = 1\n  return x`),
    /already declared/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nview\n  for x, x in items\n    p "{x}"`),
    /declared more than once|duplicate|already declared/i
  );
});

test("user functions named render or using generated names are handled safely", () => {
  const result = compile(`app "T"\nstate\n  value = 0\nview\n  p "{render()}"\nfn render\n  return 42`);
  assert.match(result.js, /function render\(\)/);
  assert.match(result.js, /function __kalmRender\(\)/);
  assert.doesNotMatch(result.js, /functions: \{ render: __kalmRender/);
  assert.doesNotThrow(() => new vm.Script(result.js));

  assert.throws(
    () => compile(`app "T"\nfn __kalmRender\n  return 1\nview\n  p "x"`),
    /reserved/
  );
});

test("resolver rejects a state and function with the same name", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  value = 1\nfn value\n  return 2\nview\n  p "{value}"`),
    /state.*function|function.*state|share/i
  );
});

test("parser rejects stray text after a function parameter list", () => {
  assert.throws(
    () => compile(`app "T"\nfn f(a) return a\nview\n  p "x"`),
    (error) => error.line === 2 && /Unexpected text after function parameters/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nfn f(a)) junk\n  return a`),
    (error) => error.line === 2 && /Unexpected text after function parameters/.test(error.message)
  );
});

test("resolver catches transitive state access in state initializers", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  a = first()\n  b = 2\nview\n  p "{a}"\nfn first\n  return second()\nfn second\n  return b`),
    (error) => error.line === 3 && /initialized|initialization/.test(error.message)
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  a = "{b}"\n  b = "hi"\nview\n  p "{a}"`),
    (error) => error.line === 3 && /used before it is declared/.test(error.message)
  );
});

test("resolver rejects fast function calls in state initializers", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  a = fib(3)\nview\n  p "{a}"\nfast fn fib(n)\n  return n`),
    (error) => error.line === 3 && /WebAssembly|initialization/.test(error.message)
  );
});

test("resolver rejects assignments to loop variables", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  items = [1]\nfn f\n  for item in items\n    item = 2`),
    /Cannot assign to loop variable/
  );
});

test("numeric literals must be complete", () => {
  for (const literal of ["0x", "10_", "1__0", "1e", "1e+"]) {
    assert.throws(
      () => compile(`app "T"\nstate\n  n = ${literal}\nview\n  p "x"`),
      (error) => /not a valid number/.test(error.message),
      `literal ${literal} should be rejected`
    );
  }
});

test("string escape sequences must be known and complete", () => {
  assert.throws(
    () => compile('app "T"\nview\n  p "a \\u12 b"'),
    (error) => /Invalid escape/.test(error.message)
  );
  assert.throws(
    () => compile('app "T"\nview\n  p "a \\x4 b"'),
    (error) => /Invalid escape/.test(error.message)
  );
  assert.throws(
    () => compile('app "T"\nview\n  p "a \\q b"'),
    (error) => /Invalid escape/.test(error.message)
  );
  assert.throws(
    () => compile('app "T"\nstate\n  n = "a \\uZZZZ"'),
    (error) => /Invalid escape/.test(error.message)
  );
});

test("string template text rejects incomplete unicode and hex escapes", () => {
  assert.throws(
    () => compile('app "T"\nstate\n  n = 1\nview\n  p "x {n} \\u12"'),
    (error) => /Invalid escape/.test(error.message)
  );
  assert.throws(
    () => compile('app "T"\nstate\n  n = 1\nview\n  p "x {n} \\x4"'),
    (error) => /Invalid escape/.test(error.message)
  );
});

test("check attaches the source to parse and resolution errors", () => {
  assert.throws(
    () => check('app "T"\nview\n  p "{nope}"\n'),
    (error) => error instanceof KalmError && error.source === 'app "T"\nview\n  p "{nope}"\n'
  );
  assert.throws(
    () => check('app "T"\nstate\n  n = 0x\nview\n  p "x"'),
    (error) => error instanceof KalmError && /not a valid number/.test(error.message)
  );
});

test("resolver rejects state initializers that pass state-reading or fast functions as arguments", () => {
  assert.throws(
    () => compile(`app "T"\nstate\n  b = 2\n  a = run(compute)\nview\n  p "{a}"\nfn run(cb)\n  return cb()\nfn compute\n  return b + 1`),
    /initialization/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  a = run(fib)\nview\n  p "{a}"\nfn run(cb)\n  return cb()\nfast fn fib(n)\n  return n`),
    /WebAssembly|initialization/
  );
  assert.throws(
    () => compile(`app "T"\nstate\n  b = 2\n  a = run(other)\nview\n  p "{a}"\nfn run(cb)\n  return cb()\nfn other\n  return b`),
    /initialization/
  );
});

test("parser rejects trailing junk after the app title", () => {
  assert.throws(
    () => compile('app "T" junk\nview\n  p "x"'),
    (error) => /Unexpected text after the app title/.test(error.message)
  );
});

test("parser rejects trailing junk after a standalone view text", () => {
  assert.throws(
    () => compile('app "T"\nview\n  "top" junkjunk'),
    (error) => /Unexpected text after a view text/.test(error.message)
  );
});

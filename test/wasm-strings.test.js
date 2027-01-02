import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/compiler.js";
import { JSDOM } from "jsdom";

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

function mount(source) {
  const html = compile(source).html;
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
  return { dom, document: dom.window.document, window: dom.window };
}

test("a fast fn with a string parameter runs via the JavaScript fallback", async () => {
  const source = `app "Greet"

fast fn greet(name: string) -> string
  return "Hi " + name

view
  p "Greet: {greet(\\"Ada\\")}"
`;
  const result = compile(source);
  assert.match(result.js, /function __kalmJs_greet\(name\)/);
  assert.doesNotMatch(result.js, /new WebAssembly\.Module/);

  const { document } = mount(source);
  await tick();
  assert.equal(document.querySelector("p").textContent, "Greet: Hi Ada");
});

test("a fast fn with a string literal is not compiled to WebAssembly", () => {
  const source = `app "Shout"

fast fn shout(msg: string) -> string
  return msg + "!"

view
  p "Out: {shout(\\"hi\\")}"
`;
  const result = compile(source);
  assert.match(result.js, /function __kalmJs_shout\(msg\)/);
  assert.doesNotMatch(result.js, /new WebAssembly\.Module/);
});

test("numeric fast fns still compile to WebAssembly alongside string fast fns", async () => {
  const source = `app "Mixed"

fast fn fib(n)
  if n < 2
    return n
  return fib(n - 1) + fib(n - 2)

fast fn greet(name: string) -> string
  return "Hi " + name

view
  p "Fib: {fib(5)}"
  p "Greet: {greet(\\"Ada\\")}"
`;
  const result = compile(source);
  assert.match(result.js, /new WebAssembly\.Module/);
  assert.match(result.js, /function __kalmJs_greet\(name\)/);
  assert.match(result.js, /function greet\(name\)/);

  const { document } = mount(source);
  await tick();
  const texts = [...document.querySelectorAll("p")].map((el) => el.textContent);
  assert.deepEqual(texts, ["Fib: 5", "Greet: Hi Ada"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { compile } from "../src/compiler.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const example = (name) => fs.readFileSync(path.join(here, "..", "examples", name), "utf8");
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

function mount(source) {
  const html = compile(source).html;
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
  });
  return { dom, document: dom.window.document, window: dom.window };
}

test("counter renders and updates through clicks", async () => {
  const { document } = mount(example("counter.kalm"));
  await tick();

  const count = document.querySelector(".count");
  const buttons = [...document.querySelectorAll("button")];

  assert.equal(count.textContent, "0");

  buttons[1].click(); // +
  await tick();
  assert.equal(count.textContent, "1");

  buttons[1].click();
  await tick();
  assert.equal(count.textContent, "2");

  buttons[0].click(); // -
  await tick();
  assert.equal(count.textContent, "1");

  buttons[2].click(); // reset
  await tick();
  assert.equal(count.textContent, "0");
});

test("delegated events receive clicks from nested child elements", async () => {
  const { document, window } = mount(`app "Delegation"

state
  clicks = 0

view
  main
    button @click clicks += 1
      span "Inner label"
`);
  await tick();

  document.querySelector("span").click();
  await tick();

  assert.equal(window.__kalm.S.clicks, 1);
});

test("delegated events provide event.currentTarget", async () => {
  const { document, window } = mount(`app "Current Target"

state
  clicked = ""

view
  main
    button "Press me" @click clicked = event.currentTarget.textContent
`);
  await tick();

  document.querySelector("button").click();
  await tick();

  assert.equal(window.__kalm.S.clicked, "Press me");
});

test("escaped quotes inside interpolated expressions render", async () => {
  const { document } = mount(`app "Escapes"

view
  p "{\\"ok\\"}"
`);
  await tick();

  assert.equal(document.querySelector("p").textContent, "ok");
});

test("hyphenated custom events and on-prefixed attributes work", async () => {
  const { document, window } = mount(`app "Custom Events"

state
  fired = 0

view
  main
    button "Ping" @my-event fired += 1
    input once
`);
  await tick();

  const button = document.querySelector("button");
  const input = document.querySelector("input");

  assert.equal(input.hasAttribute("once"), true);

  button.dispatchEvent(new window.CustomEvent("my-event", { bubbles: true }));
  await tick();
  assert.equal(window.__kalm.S.fired, 1);
});

test("camelCase custom events keep their case", async () => {
  const { document, window } = mount(`app "Camel"

state
  fired = 0

view
  main
    button "Ping" @myEvent fired += 1
`);
  await tick();

  const button = document.querySelector("button");
  button.dispatchEvent(new window.CustomEvent("myEvent", { bubbles: true }));
  await tick();
  assert.equal(window.__kalm.S.fired, 1);
});

test("radio inputs bind to state and sync checked", async () => {
  const { document, window } = mount(`app "Radio"

state
  choice = "b"

view
  main
    input type="radio" name="c" value="a" bind=choice
    input type="radio" name="c" value="b" bind=choice
    p "choice={choice}"
`);
  await tick();

  const inputs = document.querySelectorAll("input");
  assert.equal(inputs[0].checked, false);
  assert.equal(inputs[1].checked, true);

  inputs[0].checked = true;
  inputs[0].dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();

  assert.equal(window.__kalm.S.choice, "a");
  assert.equal(inputs[0].checked, true);
  assert.equal(inputs[1].checked, false);
});

test("tasks support adding, filtering, toggling, and deleting", async () => {
  const { document, window } = mount(example("tasks.kalm"));
  await tick();

  assert.equal(document.querySelectorAll("li.task").length, 3);
  assert.match(document.querySelector(".meta").textContent, /2 remaining/);

  const input = document.querySelector("input:not([type])");
  input.value = "Write Kalm tests";
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();

  document.querySelector("form.add").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await tick();

  assert.equal(document.querySelectorAll("li.task").length, 4);
  assert.match(document.querySelector(".meta").textContent, /3 remaining/);
  assert.equal(input.value, "");

  const filterButton = (label) => [...document.querySelectorAll(".filters button")].find((button) => button.textContent === label);

  filterButton("Active").click();
  await tick();
  assert.equal(document.querySelectorAll("li.task").length, 3);

  filterButton("Done").click();
  await tick();
  assert.equal(document.querySelectorAll("li.task").length, 1);

  filterButton("All").click();
  await tick();
  assert.equal(document.querySelectorAll("li.task").length, 4);

  const firstCheckbox = document.querySelector("li.task input[type='checkbox']");
  firstCheckbox.checked = false;
  firstCheckbox.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  assert.match(document.querySelector(".meta").textContent, /4 remaining/);

  document.querySelector("button.delete").click();
  await tick();
  assert.equal(document.querySelectorAll("li.task").length, 3);
});

test("keyed list reordering, prepending, and clearing keeps DOM in sync", async () => {
  const { document, window } = mount(`app "Keyed List"

state
  items = [{ id: 1, label: "one" }, { id: 2, label: "two" }, { id: 3, label: "three" }]

view
  ul
    for item in items
      li key=item.id "{item.label}"
`);
  await tick();

  const labels = () => [...document.querySelectorAll("li")].map((li) => li.textContent).join(",");
  const S = window.__kalm.S;
  assert.equal(labels(), "one,two,three");

  S.items = [S.items[2], S.items[0], S.items[1]];
  await tick();
  assert.equal(labels(), "three,one,two");

  S.items = [S.items[1]];
  await tick();
  assert.equal(labels(), "one");

  S.items = [{ id: 4, label: "four" }, ...S.items];
  await tick();
  assert.equal(labels(), "four,one");

  S.items = [...S.items, { id: 5, label: "five" }];
  await tick();
  assert.equal(labels(), "four,one,five");

  S.items = [];
  await tick();
  assert.equal(labels(), "");
});

test("calculator evaluates arithmetic", async () => {
  const { document } = mount(example("calculator.kalm"));
  await tick();

  const screen = document.querySelector(".screen");
  const key = (label) => [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === label);
  const press = async (label) => {
    key(label).click();
    await tick();
  };

  assert.equal(screen.textContent, "0");

  await press("8");
  await press("+");
  await press("4");
  await press("=");
  assert.equal(screen.textContent, "12");

  await press("C");
  await press("9");
  await press("×");
  await press("9");
  await press("=");
  assert.equal(screen.textContent, "81");
});

test("fast fibonacci example runs embedded WebAssembly", async () => {
  const { document } = mount(example("fibonacci.kalm"));
  await new Promise((resolve) => setTimeout(resolve, 80));

  const result = document.querySelectorAll(".stat strong")[1];
  const runButton = [...document.querySelectorAll("button")].find((button) =>
    button.textContent.includes("Run fast fib")
  );

  assert.equal(result.textContent, "0");
  runButton.click();
  await new Promise((resolve) => setTimeout(resolve, 120));

  assert.equal(result.textContent, "317811");
});

test("locals are scoped to their own blocks and do not hide state", async () => {
  const { document } = mount(`app "Scopes"

state
  x = 5

view
  p "{f()}"

fn f
  let before = x
  if x > 0
    let y = 1
  for i in [1]
    let x = 2
    before += x
  return x + before
`);
  await tick();

  assert.equal(document.querySelector("p").textContent, "12");
});

test("a user function named render can be called from the view", async () => {
  const { document } = mount(`app "Render Name"

view
  p "{render()}"

fn render
  return 42
`);
  await tick();

  assert.equal(document.querySelector("p").textContent, "42");
});

test("shadowing parameters, globals, and functions does not hit a TDZ", async () => {
  const { document } = mount(`app "Shadowing"

view
  p "{calculate(3)}"

fn helper
  return 7

fn calculate(value)
  let result = value
  if true
    let value = value + 10
    result += value
  let Math = Math.max(1, 2)
  let helper = helper() + Math
  return result + helper
`);
  await tick();

  assert.equal(document.querySelector("p").textContent, "25");
});

test("duplicate keys warn and keep every keyed item in sync", async () => {
  const { document, window } = mount(`app "Duplicate Keys"

state
  items = [1, 2]

view
  ul
    for item in items
      li key=item "{item}"
`);
  await tick();

  const labels = () => [...document.querySelectorAll("li")].map((li) => li.textContent).join(",");
  const warnings = [];
  window.console.warn = (...args) => warnings.push(args.join(" "));
  const S = window.__kalm.S;
  assert.equal(labels(), "1,2");

  S.items = [1, 1, 2];
  await tick();
  assert.equal(labels(), "1,1,2");
  assert.equal(document.querySelectorAll("li").length, 3);
  assert.ok(warnings.some((message) => /duplicate/i.test(message)));

  S.items = [2, 1, 1];
  await tick();
  assert.equal(labels(), "2,1,1");
  assert.equal(document.querySelectorAll("li").length, 3);

  S.items = [1, 1, 2];
  await tick();
  assert.equal(labels(), "1,1,2");
  assert.equal(document.querySelectorAll("li").length, 3);
});

test("numeric bind uses valueAsNumber and maps an empty field to null", async () => {
  const { document, window } = mount(`app "Number Binding"

state
  n = 1

view
  main
    input type="number" bind=n
    input type="range" bind=n min="0" max="10"
    p "{n + 1}"
`);
  await tick();

  const numberInput = document.querySelector('input[type="number"]');
  const rangeInput = document.querySelector('input[type="range"]');
  const output = document.querySelector("p");
  const S = window.__kalm.S;

  assert.equal(numberInput.value, "1");
  assert.equal(S.n, 1);
  assert.equal(output.textContent, "2");

  numberInput.value = "5";
  numberInput.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  assert.equal(S.n, 5);
  assert.equal(typeof S.n, "number");
  assert.equal(output.textContent, "6");

  numberInput.value = "";
  numberInput.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  assert.equal(S.n, null);
  assert.equal(numberInput.value, "");
  assert.equal(output.textContent, "1");

  rangeInput.value = "8";
  rangeInput.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  assert.equal(S.n, 8);
  assert.equal(typeof S.n, "number");
  assert.equal(output.textContent, "9");
});

test("keyed reordering moves only items outside the longest increasing subsequence", async () => {
  const { document, window } = mount(`app "Minimal Moves"

state
  items = [{ id: 1, label: "one" }, { id: 2, label: "two" }, { id: 3, label: "three" }]

view
  ul
    for item in items
      li key=item.id "{item.label}"
`);
  await tick();

  const list = document.querySelector("ul");
  const labels = () => [...document.querySelectorAll("li")].map((li) => li.textContent).join(",");
  const originalInsertBefore = list.insertBefore.bind(list);
  let insertions = 0;
  list.insertBefore = (node, reference) => {
    insertions++;
    return originalInsertBefore(node, reference);
  };

  const S = window.__kalm.S;
  S.items = [S.items[1], S.items[2], S.items[0]];
  await tick();

  assert.equal(labels(), "two,three,one");
  assert.equal(insertions, 1);
});

test("svg elements render in the SVG namespace", async () => {
  const { document } = mount(`app "Svg"

view
  svg viewBox="0 0 24 24"
    circle cx="4" cy="4" r="3"
    path d="M0 0 L10 10"
`);
  await tick();

  assert.equal(document.querySelector("svg").namespaceURI, "http://www.w3.org/2000/svg");
  assert.equal(document.querySelector("circle").namespaceURI, "http://www.w3.org/2000/svg");
  assert.equal(document.querySelector("path").namespaceURI, "http://www.w3.org/2000/svg");
});

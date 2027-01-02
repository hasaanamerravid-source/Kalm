import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/compiler.js";
import { JSDOM } from "jsdom";

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

const STDLIB_FNS = ["abs", "min", "max", "clamp", "round", "floor", "ceil", "len", "join", "upper", "lower", "trim"];

test("generated JavaScript defines the Kalm standard library", () => {
  const result = compile('app "T"\nview\n  p "x"\n');
  for (const name of STDLIB_FNS) {
    assert.match(result.js, new RegExp(`function ${name}\\(`), `${name} missing from generated JS`);
  }
});

test("stdlib functions resolve as globals", () => {
  const result = compile('app "T"\nview\n  p "Max: {max(1, 5)}"\n');
  assert.match(result.js, /max\(1, 5\)/);
});

test("stdlib functions render correct values in a page", async () => {
  const source = `app "Stdlib"

view
  p "Max: {max(1, 5)}"
  p "Min: {min(3, 1, 2)}"
  p "Abs: {abs(-4)}"
  p "Clamp: {clamp(9, 1, 3)}"
  p "Round: {round(2.4)}"
  p "Floor: {floor(2.7)}"
  p "Ceil: {ceil(2.1)}"
  p "Len: {len(\\"hello\\")}"
  p "Join: {join([1, 2], \\"-\\")}"
  p "Upper: {upper(\\"hi\\")}"
  p "Lower: {lower(\\"HI\\")}"
  p "Trim: {trim(\\"  hi  \\")}"
`;
  const html = compile(source).html;
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
  await tick();
  const texts = [...dom.window.document.querySelectorAll("p")].map((el) => el.textContent);
  assert.deepEqual(texts, [
    "Max: 5",
    "Min: 1",
    "Abs: 4",
    "Clamp: 3",
    "Round: 2",
    "Floor: 2",
    "Ceil: 3",
    "Len: 5",
    "Join: 1-2",
    "Upper: HI",
    "Lower: hi",
    "Trim: hi",
  ]);
});

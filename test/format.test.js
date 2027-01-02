import test from "node:test";
import assert from "node:assert/strict";
import { format } from "../src/format.js";
import { parseSource } from "../src/parser.js";

const BLOCK_START = /^(app|title|state|style|view|page|fn|fast fn|if|else if|else|while|for)\b/;

test("format normalizes indentation to two spaces per block level", () => {
  const src = 'app "T"\nstate\n    count = 0\nview\n  p "x"\n';
  assert.equal(format(src), 'app "T"\nstate\n  count = 0\nview\n  p "x"\n');
});

test("format is idempotent", () => {
  const src = `app "T"
state
  count = 0

view
  p "x"
`;
  const once = format(src);
  assert.equal(format(once), once);
});

test("format rejects invalid Kalm sources", () => {
  assert.throws(() => format('app "T"\nbanana\n'), /top-level/);
});

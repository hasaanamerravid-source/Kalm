import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/compiler.js";
import { buildSourceMap } from "../src/sourcemap.js";

test("buildSourceMap encodes one mapping per generated line", () => {
  const jsLines = ["line0", "line1", "line2"];
  // owners: null, 4, 7 (0-based source lines)
  const map = buildSourceMap(jsLines, [null, 4, 7]);
  assert.equal(map.version, 3);
  assert.deepEqual(map.sources, ["input.kalm"]);
  assert.equal(typeof map.mappings, "string");
  assert.ok(map.mappings.length > 0);
  // Decode the mappings and check two segments exist (lines 1 and 2).
  const segments = map.mappings.split(";").filter((line) => line.length > 0);
  assert.equal(segments.length, 2);
});

test("compile emits a sourceMappingURL data URI for the generated script", () => {
  const result = compile('app "Map"\n\nstate\n  count = 0\n');
  const script = result.html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.match(script, /\/\/# sourceMappingURL=data:application\/json;base64,[A-Za-z0-9+/=]+/);
  const comment = script.match(/\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)/);
  assert.ok(comment, "expected a sourceMappingURL data URI");
  const json = JSON.parse(Buffer.from(comment[1], "base64").toString("utf8"));
  assert.equal(json.version, 3);
  assert.equal(json.sources.length, 1);
  assert.equal(typeof json.mappings, "string");
});

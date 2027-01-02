import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compile } from "../src/compiler.js";

test("import loads and merges another .kalm file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kalm-import-"));
  fs.writeFileSync(path.join(dir, "helper.kalm"), 'state\n  answer = 42\n');
  const main = `import "helper.kalm"\n\nview\n  p "Value: {answer}"\n`;
  const result = compile(main, { filename: path.join(dir, "main.kalm") });
  assert.match(result.js, /const answer = 42/);
  assert.match(result.js, /Value: \$\{S\.answer\}/);
});

test("import of a missing file is an error", () => {
  assert.throws(
    () => compile('import "missing.kalm"\n', { filename: "/tmp/opencode/main.kalm" }),
    (error) => /ENOENT/.test(error.message) || /cannot find/i.test(error.message)
  );
});

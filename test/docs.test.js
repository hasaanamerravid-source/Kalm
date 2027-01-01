import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../src/compiler.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

function filesIn(directory) {
  const absolute = path.join(root, directory);
  if (!fs.existsSync(absolute)) return [];
  const out = [];
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesIn(relative));
    else out.push(relative);
  }
  return out.sort();
}

test("docs copies match their source directories", () => {
  const srcFiles = filesIn("src").map((file) => path.basename(file));
  const docsSrcFiles = filesIn("docs/src").map((file) => path.basename(file));
  assert.deepEqual(docsSrcFiles, srcFiles);
  for (const file of srcFiles) {
    assert.equal(
      fs.readFileSync(path.join(root, "docs/src", file), "utf8"),
      fs.readFileSync(path.join(root, "src", file), "utf8"),
      `docs/src/${file} is stale`
    );
  }

  const playgroundFiles = filesIn("playground").map((file) => file.slice("playground/".length));
  const docsPlaygroundFiles = filesIn("docs/playground").map((file) => file.slice("docs/playground/".length));
  assert.deepEqual(docsPlaygroundFiles, playgroundFiles);
  for (const file of playgroundFiles) {
    assert.equal(
      fs.readFileSync(path.join(root, "docs/playground", file), "utf8"),
      fs.readFileSync(path.join(root, "playground", file), "utf8"),
      `docs/playground/${file} is stale`
    );
  }

  const assets = filesIn("assets").map((file) => file.slice("assets/".length));
  const docsAssets = filesIn("docs/assets").map((file) => file.slice("docs/assets/".length));
  assert.deepEqual(docsAssets, assets);
  for (const file of assets) {
    assert.deepEqual(
      fs.readFileSync(path.join(root, "docs/assets", file)),
      fs.readFileSync(path.join(root, "assets", file)),
      `docs/assets/${file} is stale`
    );
  }

  assert.equal(fs.existsSync(path.join(root, "docs/playground/playground")), false);
});

test("docs examples match example sources and compiled output", () => {
  const examples = fs
    .readdirSync(path.join(root, "examples"))
    .filter((name) => name.endsWith(".kalm"))
    .sort();
  const docsExamples = filesIn("docs/examples").map((file) => path.basename(file));
  const expected = examples.flatMap((name) => [name, name.replace(/\.kalm$/, ".html")]).sort();
  assert.deepEqual(docsExamples, expected);

  for (const name of examples) {
    const source = fs.readFileSync(path.join(root, "examples", name), "utf8");
    assert.equal(fs.readFileSync(path.join(root, "docs/examples", name), "utf8"), source, `docs/examples/${name} is stale`);
    assert.equal(
      fs.readFileSync(path.join(root, "docs/examples", name.replace(/\.kalm$/, ".html")), "utf8"),
      compile(source).html,
      `docs/examples/${name.replace(/\.kalm$/, ".html")} is stale`
    );
  }
});

test("landing page does not claim untested task persistence", () => {
  const index = fs.readFileSync(path.join(root, "docs/index.html"), "utf8");
  assert.doesNotMatch(index, /persist/i);
  assert.match(index, /Add, filter, complete, and delete task state in the reactive UI\./);
});

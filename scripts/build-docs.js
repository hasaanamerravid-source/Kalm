#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../src/compiler.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsRoot = path.join(root, "docs");
const checkOnly = process.argv.includes("--check");
const managedDirectories = ["assets", "src", "playground", "examples"];

async function listFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(absolute)));
    else files.push(absolute);
  }
  return files.sort();
}

async function readMap(directory, prefix = "") {
  const map = new Map();
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return map;
    throw error;
  }

  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      for (const [key, value] of await readMap(absolute, relative)) map.set(key, value);
    } else {
      map.set(relative, await fs.readFile(absolute));
    }
  }
  return map;
}

async function expectedDocs() {
  const expected = new Map();

  const srcRoot = path.join(root, "src");
  for (const file of await listFiles(srcRoot)) {
    const relative = path.relative(srcRoot, file).split(path.sep).join("/");
    expected.set(`src/${relative}`, await fs.readFile(file));
  }

  const assetsRoot = path.join(root, "assets");
  for (const file of await listFiles(assetsRoot)) {
    const relative = path.relative(assetsRoot, file).split(path.sep).join("/");
    expected.set(`assets/${relative}`, await fs.readFile(file));
  }

  const playgroundRoot = path.join(root, "playground");
  for (const file of await listFiles(playgroundRoot)) {
    const relative = path.relative(playgroundRoot, file).split(path.sep).join("/");
    expected.set(`playground/${relative}`, await fs.readFile(file));
  }

  const examplesRoot = path.join(root, "examples");
  const exampleFiles = (await listFiles(examplesRoot)).filter((file) => file.endsWith(".kalm"));
  for (const file of exampleFiles) {
    const name = path.basename(file);
    const source = await fs.readFile(file, "utf8");
    expected.set(`examples/${name}`, Buffer.from(source, "utf8"));
    expected.set(`examples/${name.replace(/\.kalm$/, ".html")}`, Buffer.from(compile(source).html, "utf8"));
  }

  expected.set(".nojekyll", Buffer.from("", "utf8"));
  return expected;
}

function compareTrees(expected, actual) {
  const differences = [];
  const keys = new Set([...expected.keys(), ...actual.keys()]);

  for (const key of [...keys].sort()) {
    if (!actual.has(key)) {
      differences.push(`docs/${key} is missing`);
    } else if (!expected.has(key)) {
      differences.push(`docs/${key} should not exist`);
    } else if (!expected.get(key).equals(actual.get(key))) {
      differences.push(`docs/${key} is out of date`);
    }
  }

  return differences;
}

async function writeDocs(expected) {
  await fs.mkdir(docsRoot, { recursive: true });
  for (const directory of managedDirectories) {
    await fs.rm(path.join(docsRoot, directory), { recursive: true, force: true });
  }

  for (const [relative, contents] of expected) {
    const target = path.join(docsRoot, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
  }
}

const expected = await expectedDocs();

if (checkOnly) {
  const actual = new Map();
  for (const directory of managedDirectories) {
    for (const [relative, contents] of await readMap(path.join(docsRoot, directory), directory)) {
      actual.set(relative, contents);
    }
  }
  try {
    actual.set(".nojekyll", await fs.readFile(path.join(docsRoot, ".nojekyll")));
  } catch {
    // Reported as missing by compareTrees when absent.
  }

  const differences = compareTrees(expected, actual);
  if (differences.length) {
    console.error("docs/ is out of date. Run `npm run build:docs` and commit the result.");
    for (const difference of differences) console.error(`  - ${difference}`);
    process.exitCode = 1;
  } else {
    console.log("docs/ is up to date.");
  }
} else {
  await writeDocs(expected);
  console.log(`Built docs/ (${expected.size} files).`);
}

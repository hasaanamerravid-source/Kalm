#!/usr/bin/env node

import fs from "node:fs/promises";
import fssync from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile, check, KalmError } from "../src/compiler.js";
import { formatError } from "../src/errors.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const HELP = `Kalm 0.1.0 — a calm, browser-first language

Usage:
  kalm build <file.kalm> [options]
  kalm check <file.kalm>
  kalm editor [--port 4321] [--host 127.0.0.1]
  kalm playground [--port 4321] [--host 127.0.0.1]
  kalm help

Build options:
  -o, --out <file.html>   Output HTML path
  -w, --watch             Rebuild when the source changes

Examples:
  kalm build examples/counter.kalm
  kalm build app.kalm -o public/index.html
  kalm check app.kalm
  kalm playground
`;

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith("-") ? args[0] : "build";
  const rest = command === args[0] ? args.slice(1) : args;
  const positional = [];
  const options = { port: 4321, host: "127.0.0.1" };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];

    if (arg === "-o" || arg === "--out") {
      options.out = rest[++i];
    } else if (arg === "-w" || arg === "--watch") {
      options.watch = true;
    } else if (arg === "--port") {
      options.port = Number(rest[++i] || 4321);
    } else if (arg === "--host") {
      options.host = rest[++i] || "127.0.0.1";
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      options.version = true;
    } else if (arg.startsWith("--out=")) {
      options.out = arg.slice("--out=".length);
    } else if (arg.startsWith("--port=")) {
      options.port = Number(arg.slice("--port=".length));
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, options };
}

function defaultOutput(input) {
  if (/\.kalm$/i.test(input)) return input.replace(/\.kalm$/i, ".html");
  return `${input}.html`;
}

async function buildOnce(input, output) {
  const source = await fs.readFile(input, "utf8");
  const result = compile(source, { target: "#app" });
  await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
  await fs.writeFile(output, result.html, "utf8");
  return result;
}

async function runBuild(positional, options) {
  const input = positional[0];
  if (!input) {
    console.error("Error: missing input file.\n");
    console.log(HELP);
    process.exitCode = 1;
    return;
  }

  const output = options.out || defaultOutput(input);

  const rebuild = async () => {
    try {
      const result = await buildOnce(input, output);
      const bytes = Buffer.byteLength(result.html, "utf8");
      console.log(`✓ ${input} → ${output} (${(bytes / 1024).toFixed(1)} KB)`);
    } catch (error) {
      if (error instanceof KalmError) {
        console.error(formatError(error, input));
      } else if (error.code === "ENOENT") {
        console.error(`Error: cannot find file "${input}".`);
      } else {
        console.error(error.stack || error.message);
      }
      if (!options.watch) process.exitCode = 1;
    }
  };

  await rebuild();

  if (options.watch) {
    console.log("Watching for changes. Press Ctrl+C to stop.");
    let timer = null;
    fssync.watchFile(path.resolve(input), { interval: 150 }, () => {
      clearTimeout(timer);
      timer = setTimeout(rebuild, 60);
    });
  }
}

async function runCheck(positional) {
  const input = positional[0];
  if (!input) {
    console.error("Error: missing input file.");
    process.exitCode = 1;
    return;
  }

  try {
    const source = await fs.readFile(input, "utf8");
    const result = compile(source);
    const stats = check(source);
    console.log(`✓ ${input} is valid Kalm.`);
    console.log(`  title:      ${stats.title}`);
    console.log(`  state:      ${stats.stateCount}`);
    console.log(`  functions:  ${stats.functionCount}`);
    console.log(`  view roots: ${stats.viewCount}`);
    console.log(`  style blocks: ${stats.styleBlockCount}`);
    console.log(`  output:     ${Buffer.byteLength(result.html, "utf8")} bytes`);
  } catch (error) {
    if (error instanceof KalmError) {
      console.error(formatError(error, input));
    } else {
      console.error(error.stack || error.message);
    }
    process.exitCode = 1;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".kalm": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function runPlayground(options) {
  const root = packageRoot;

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${options.host}:${options.port}`);
      let pathname = decodeURIComponent(url.pathname);
      const entry = options.entry || "/playground/";

      if (pathname === "/") {
        response.writeHead(302, { Location: entry });
        response.end();
        return;
      }

      const resolved = path.resolve(root, `.${pathname}`);
      if (!resolved.startsWith(root + path.sep) && resolved !== root) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }

      let filePath = resolved;
      const stat = await fs.stat(filePath).catch(() => null);

      if (stat && stat.isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }

      const data = await fs.readFile(filePath);
      const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
      response.writeHead(200, {
        "Content-Type": type,
        "Cache-Control": "no-store",
      });
      response.end(data);
    } catch (error) {
      if (error.code === "ENOENT") {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("404 — Kalm playground file not found.");
      } else {
        response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        response.end(error.stack || error.message);
      }
    }
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${options.port} is busy. Try: kalm playground --port ${options.port + 1}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });

  server.listen(options.port, options.host, () => {
    const entry = options.entry || "/playground/";
    console.log("Kalm server is running:");
    console.log(`  editor:     http://${options.host}:${options.port}/editor/`);
    console.log(`  playground: http://${options.host}:${options.port}/playground/`);
    console.log(`  entry:      http://${options.host}:${options.port}${entry}`);
    console.log("Press Ctrl+C to stop.");
  });
}

async function main() {
  const { command, positional, options } = parseArgs(process.argv);

  if (options.version || command === "version" || command === "--version") {
    console.log("kalm 0.1.0");
    return;
  }

  if (options.help || command === "help") {
    console.log(HELP);
    return;
  }

  if (command === "build") {
    await runBuild(positional, options);
  } else if (command === "check") {
    await runCheck(positional);
  } else if (command === "playground" || command === "serve") {
    options.entry = "/playground/";
    await runPlayground(options);
  } else if (command === "editor" || command === "edit") {
    options.entry = "/editor/";
    await runPlayground(options);
  } else {
    console.error(`Unknown command "${command}".\n`);
    console.log(HELP);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

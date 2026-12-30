import { compile } from "../src/compiler.js";
import { formatError } from "../src/errors.js";

const STORAGE_KEY = "kalm-editor-code-v1";
const FILE_STORAGE_KEY = "kalm-editor-filename-v1";

const DEFAULT_CODE = `app "My Kalm Editor"

state
  name = "friend"
  waves = 0

style
  body
    margin: 0
    min-height: 100vh
    display: grid
    place-items: center
    font-family: system-ui, sans-serif
    background: #0b1020
    color: white
  .card
    text-align: center
  button
    font: inherit
    font-weight: 800
    border: 0
    border-radius: 14px
    padding: 12px 18px
    background: #7cf5ff
    color: #06202a
    cursor: pointer

view
  main.card
    h1 "Hello, {name}!"
    p "Waves: {waves}"
    button "Wave" @click waves += 1
`;

const KEYWORDS = new Set([
  "app",
  "title",
  "state",
  "style",
  "css",
  "view",
  "page",
  "fn",
  "fast",
  "if",
  "else",
  "for",
  "in",
  "while",
  "return",
  "let",
  "break",
  "continue",
  "true",
  "false",
  "null",
  "and",
  "or",
  "not",
]);

const BLOCK_KEYWORDS = new Set([
  "app",
  "title",
  "state",
  "style",
  "css",
  "view",
  "page",
  "fn",
  "fast",
]);

const TOKEN_PATTERN =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[A-Za-z0-9_-]+)|(\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z-][\w-]*)(?=\s*:)|([.#][A-Za-z0-9_-]+)|([A-Za-z_$][\w$]*)/g;

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function highlightLine(line) {
  const trimmed = line.trimStart();

  if (trimmed.startsWith("//") || trimmed === "#" || /^#\s/.test(trimmed)) {
    return `<span class="token-comment">${escapeHtml(line)}</span>`;
  }

  let result = "";
  let lastIndex = 0;
  let match;

  TOKEN_PATTERN.lastIndex = 0;

  while ((match = TOKEN_PATTERN.exec(line)) !== null) {
    result += escapeHtml(line.slice(lastIndex, match.index));
    lastIndex = match.index + match[0].length;

    const [full, string, eventName, number, functionName, property, selector, identifier] = match;

    if (string) {
      result += `<span class="token-string">${escapeHtml(full)}</span>`;
    } else if (eventName) {
      result += `<span class="token-event">${escapeHtml(full)}</span>`;
    } else if (number) {
      result += `<span class="token-number">${escapeHtml(full)}</span>`;
    } else if (functionName) {
      if (KEYWORDS.has(functionName)) {
        const className = BLOCK_KEYWORDS.has(functionName) ? "token-block" : "token-keyword";
        result += `<span class="${className}">${escapeHtml(full)}</span>`;
      } else {
        result += `<span class="token-function">${escapeHtml(full)}</span>`;
      }
    } else if (property) {
      result += `<span class="token-property">${escapeHtml(full)}</span>`;
    } else if (selector) {
      result += `<span class="token-selector">${escapeHtml(full)}</span>`;
    } else if (identifier) {
      if (KEYWORDS.has(identifier)) {
        const className = BLOCK_KEYWORDS.has(identifier) ? "token-block" : "token-keyword";
        result += `<span class="${className}">${escapeHtml(full)}</span>`;
      } else {
        result += escapeHtml(full);
      }
    } else {
      result += escapeHtml(full);
    }
  }

  result += escapeHtml(line.slice(lastIndex));
  return result;
}

function highlightKalm(source) {
  return source.split("\n").map(highlightLine).join("\n");
}

const codeInput = document.querySelector("#codeInput");
const highlightCode = document.querySelector("#highlightCode");
const gutter = document.querySelector("#gutter");
const cursorPosition = document.querySelector("#cursorPosition");
const lineCount = document.querySelector("#lineCount");
const charCount = document.querySelector("#charCount");
const saveState = document.querySelector("#saveState");
const fileNameLabel = document.querySelector("#fileName");
const tabLabel = document.querySelector(".tab");
const errorBar = document.querySelector("#errorBar");
const fileInput = document.querySelector("#fileInput");

let fileName = localStorage.getItem(FILE_STORAGE_KEY) || "hello.kalm";
let saveTimer = null;

function syncFileName() {
  fileNameLabel.textContent = fileName;
  tabLabel.textContent = fileName;
  document.title = `${fileName} — Kalm Editor`;
  localStorage.setItem(FILE_STORAGE_KEY, fileName);
}

function updateGutter(lineTotal) {
  gutter.innerHTML = Array.from({ length: lineTotal }, (_, index) => `<div>${index + 1}</div>`).join("");
}

function updateCursor() {
  const position = codeInput.selectionStart;
  const before = codeInput.value.slice(0, position);
  const line = before.split("\n").length;
  const lastNewline = before.lastIndexOf("\n");
  const column = position - lastNewline;
  cursorPosition.textContent = `Ln ${line}, Col ${column}`;
}

function render({ updateSaved = true } = {}) {
  const source = codeInput.value;
  const lines = source.split("\n");

  highlightCode.innerHTML = highlightKalm(source) + (source.endsWith("\n") ? " " : "");
  updateGutter(lines.length);
  lineCount.textContent = `${lines.length} line${lines.length === 1 ? "" : "s"}`;
  charCount.textContent = `${source.length} chars`;
  updateCursor();

  if (updateSaved) {
    saveState.textContent = "editing…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      localStorage.setItem(STORAGE_KEY, source);
      saveState.textContent = "saved in this browser";
    }, 250);
  }
}

function showError(error) {
  errorBar.classList.remove("notice");
  errorBar.hidden = false;
  errorBar.textContent = formatError(error, fileName);
  saveState.textContent = "compile error";
}

function showNotice(message) {
  errorBar.classList.add("notice");
  errorBar.hidden = false;
  errorBar.textContent = message;
  saveState.textContent = "downloaded HTML";
}

function clearError() {
  errorBar.classList.remove("notice");
  errorBar.hidden = true;
  errorBar.textContent = "";
}

function replaceSelection(replacement, selectOffset = replacement.length) {
  const start = codeInput.selectionStart;
  const end = codeInput.selectionEnd;
  const value = codeInput.value;

  codeInput.value = value.slice(0, start) + replacement + value.slice(end);
  const caret = start + selectOffset;
  codeInput.selectionStart = codeInput.selectionEnd = caret;
  render();
  codeInput.focus();
}

function downloadFile(name, content, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function runInBrowser() {
  clearError();

  let result;
  try {
    result = compile(codeInput.value, { target: "#app" });
  } catch (error) {
    showError(error);
    return;
  }

  const blob = new Blob([result.html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const previewWindow = window.open(url, "_blank");

  if (!previewWindow) {
    URL.revokeObjectURL(url);
    const htmlName = fileName.replace(/\.kalm$/i, "") + ".html";
    downloadFile(htmlName, result.html, "text/html;charset=utf-8");
    showNotice("Pop-up preview was blocked, so Kalm downloaded the compiled HTML instead. Open that HTML file in any browser.");
    return;
  }

  // The generated preview does not need access back to the editor.
  previewWindow.opener = null;
  saveState.textContent = "preview opened";
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

codeInput.value = localStorage.getItem(STORAGE_KEY) || DEFAULT_CODE;
syncFileName();
render({ updateSaved: false });
saveState.textContent = "ready";

codeInput.addEventListener("input", () => {
  clearError();
  render();
});

codeInput.addEventListener("scroll", () => {
  highlightCode.parentElement.scrollTop = codeInput.scrollTop;
  highlightCode.parentElement.scrollLeft = codeInput.scrollLeft;
  gutter.scrollTop = codeInput.scrollTop;
});

codeInput.addEventListener("click", updateCursor);
codeInput.addEventListener("keyup", updateCursor);

codeInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    downloadFile(fileName, codeInput.value);
    saveState.textContent = "saved .kalm file";
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    runInBrowser();
    return;
  }

  if (event.key === "Tab") {
    event.preventDefault();
    replaceSelection("  ");
    return;
  }

  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    const position = codeInput.selectionStart;
    const value = codeInput.value;
    const lineStart = value.lastIndexOf("\n", position - 1) + 1;
    const currentLine = value.slice(lineStart, position);
    const indent = currentLine.match(/^\s*/)[0];
    const trimmed = currentLine.trim();
    const startsBlock = /^(fast\s+fn|fn|if|else|for|while|state|style|view)\b/.test(trimmed);
    const extraIndent = startsBlock ? "  " : "";
    replaceSelection(`\n${indent}${extraIndent}`);
  }
});

document.querySelector("#newButton").addEventListener("click", () => {
  if (!window.confirm("Start a new Kalm file? The current code remains saved in this browser until replaced.")) return;
  fileName = "untitled.kalm";
  codeInput.value = `app "New Kalm App"\n\nview\n  h1 "Hello from Kalm"\n`;
  syncFileName();
  clearError();
  render();
  codeInput.focus();
});

document.querySelector("#openButton").addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    codeInput.value = text;
    fileName = file.name.replace(/\.txt$/i, ".kalm");
    syncFileName();
    clearError();
    render();
    saveState.textContent = `opened ${file.name}`;
  } catch (error) {
    showError(error);
  } finally {
    fileInput.value = "";
  }
});

document.querySelector("#saveButton").addEventListener("click", () => {
  downloadFile(fileName, codeInput.value);
  saveState.textContent = "saved .kalm file";
});

document.querySelector("#runButton").addEventListener("click", runInBrowser);

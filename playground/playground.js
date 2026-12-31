import { compile } from "../src/compiler.js";
import { formatError } from "../src/errors.js";

const DEFAULT_CODE = `app "Welcome to Kalm"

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
    width: min(90vw, 460px)
    padding: 34px
    border-radius: 28px
    background: rgba(255,255,255,.08)
    border: 1px solid rgba(255,255,255,.14)
    text-align: center
  h1
    margin-top: 0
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
    p "Kalm keeps HTML, CSS, state, and actions in one calm file."
    p "Waves: {waves}"
    button "Wave 👋" @click waves += 1

fn reset
  waves = 0
`;

const codeElement = document.querySelector("#code");
const preview = document.querySelector("#preview");
const errorPanel = document.querySelector("#errorPanel");
const statusPill = document.querySelector("#statusPill");
const runButton = document.querySelector("#runButton");
const downloadButton = document.querySelector("#downloadButton");
const exampleSelect = document.querySelector("#exampleSelect");

let currentHtml = "";
let debounceTimer = null;

function setStatus(text, hasError = false) {
  statusPill.textContent = text;
  statusPill.className = hasError ? "status error" : "status";
}

function run() {
  try {
    const result = compile(codeElement.value, { target: "#app" });
    currentHtml = result.html;
    preview.srcdoc = currentHtml;
    errorPanel.hidden = true;
    errorPanel.textContent = "";
    setStatus("compiled");
  } catch (error) {
    errorPanel.hidden = false;
    errorPanel.textContent = formatError(error, "playground.kalm");
    setStatus("error", true);
  }
}

function scheduleRun() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(run, 220);
}

codeElement.value = DEFAULT_CODE;
codeElement.addEventListener("input", scheduleRun);

codeElement.addEventListener("keydown", (event) => {
  if (event.key === "Tab") {
    event.preventDefault();
    const start = codeElement.selectionStart;
    const end = codeElement.selectionEnd;
    const value = codeElement.value;
    codeElement.value = `${value.slice(0, start)}  ${value.slice(end)}`;
    codeElement.selectionStart = codeElement.selectionEnd = start + 2;
    scheduleRun();
  }

  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    run();
  }
});

runButton.addEventListener("click", run);

downloadButton.addEventListener("click", () => {
  if (!currentHtml) run();
  const blob = new Blob([currentHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "kalm-app.html";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
});

exampleSelect.addEventListener("change", async () => {
  const name = exampleSelect.value;
  try {
    const response = await fetch(`../examples/${name}.kalm`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load ${name}.kalm`);
    codeElement.value = await response.text();
    run();
  } catch (error) {
    errorPanel.hidden = false;
    errorPanel.textContent = `Could not load example over file://. Start the playground with "npm run playground" or use the default code.\n\n${error.message}`;
    setStatus("load error", true);
  }
});

const allowedExamples = new Set([...exampleSelect.options].map((option) => option.value));

async function initializeFromQuery() {
  const requested = new URLSearchParams(window.location.search).get("example");

  if (requested && allowedExamples.has(requested)) {
    try {
      const response = await fetch(`../examples/${requested}.kalm`, { cache: "no-store" });
      if (response.ok) {
        codeElement.value = await response.text();
        exampleSelect.value = requested;
      }
    } catch {
      // The default sample remains usable when opened directly from file://.
    }
  }

  run();
}

initializeFromQuery();

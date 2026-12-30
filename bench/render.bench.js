import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import { compile } from "../src/compiler.js";

const SOURCE = `app "List Render Benchmark"

state
  items = []
  selected = 0

view
  main
    ul.list
      for item in items
        li.item key=item.id
          button @click selected = item.id
            span.id "#{item.id}"
            span.label "{item.label}"
`;

const ITEM_COUNT = Number(process.env.KALM_RENDER_ITEMS || 1000);
const UPDATES = Number(process.env.KALM_RENDER_UPDATES || 10);

function makeItems(prefix) {
  return Array.from({ length: ITEM_COUNT }, (_, index) => ({
    id: index + 1,
    label: `${prefix} ${index + 1}`,
  }));
}

async function tick() {
  // The runtime batches work in queueMicrotask; a timer also lets jsdom settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const { html } = compile(SOURCE);
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
});

await tick();

const window = dom.window;
const document = window.document;
const S = window.__kalm.S;

if (!S) throw new Error("Generated app did not expose state.");

let start = performance.now();
S.items = makeItems("First");
await tick();
const initialMs = performance.now() - start;

const rowCount = document.querySelectorAll("li.item").length;
if (rowCount !== ITEM_COUNT) {
  throw new Error(`Expected ${ITEM_COUNT} rows, found ${rowCount}.`);
}

const updateTimes = [];
for (let update = 0; update < UPDATES; update++) {
  const prefix = update % 2 === 0 ? "Updated" : "Changed";
  start = performance.now();
  S.items = makeItems(`${prefix} ${update}`);
  await tick();
  updateTimes.push(performance.now() - start);
}

const averageUpdate = updateTimes.reduce((sum, value) => sum + value, 0) / updateTimes.length;
const totalUpdate = updateTimes.reduce((sum, value) => sum + value, 0);

console.log(
  JSON.stringify(
    {
      note: "jsdom vdom/DOM patch benchmark; excludes browser layout, paint, and real input cost.",
      items: ITEM_COUNT,
      updates: UPDATES,
      initialRenderMs: Number(initialMs.toFixed(2)),
      averageKeyedUpdateMs: Number(averageUpdate.toFixed(2)),
      totalUpdateMs: Number(totalUpdate.toFixed(2)),
      rows: document.querySelectorAll("li.item").length,
      elementsWithStoredHandlers: [...document.querySelectorAll("button")].filter(
        (button) => button.__dewEvents && button.__dewEvents.size > 0
      ).length,
    },
    null,
    2
  )
);

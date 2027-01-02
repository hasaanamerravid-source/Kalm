// The Kalm standard library. These function declarations are embedded in
// generated JavaScript as top-level declarations, so they become globals
// in the generated page (classic scripts create global bindings for
// top-level function declarations).

const FUNCTIONS = [
  "function abs(x) { return Math.abs(x); }",
  "function min() { return Math.min.apply(null, arguments); }",
  "function max() { return Math.max.apply(null, arguments); }",
  "function clamp(x, min, max) { return Math.min(Math.max(x, min), max); }",
  "function round(x) { return Math.round(x); }",
  "function floor(x) { return Math.floor(x); }",
  "function ceil(x) { return Math.ceil(x); }",
  "function len(x) { if (Array.isArray(x)) return x.length; if (typeof x === \"string\") return x.length; return 0; }",
  "function join(list, sep) { if (Array.isArray(list)) return list.join(sep === undefined ? \",\" : sep); return String(list); }",
  "function upper(s) { return String(s).toUpperCase(); }",
  "function lower(s) { return String(s).toLowerCase(); }",
  "function trim(s) { return String(s).trim(); }",
];

// Returns the stdlib function declarations, newline-terminated.
export function stdlibPrelude() {
  return FUNCTIONS.join("\n") + "\n";
}

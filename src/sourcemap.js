// Minimal source map (version 3) support for generated Kalm JavaScript.
// Only the subset needed for line-to-line mappings is implemented: each
// generated line maps to one source line.

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeVlq(value) {
  let vlq = value < 0 ? ((-value) << 1) + 1 : value << 1;
  let result = "";
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    result += BASE64_CHARS[digit];
  } while (vlq > 0);
  return result;
}

// jsLines: the generated JS lines.
// owners: same length; each entry is the 0-based source line to map to, or
// null when the line has no mapping.
export function buildSourceMap(jsLines, owners) {
  let prevSourceLine = 0;
  const lines = [];

  for (let i = 0; i < jsLines.length; i++) {
    if (owners[i] == null) {
      lines.push("");
      continue;
    }
    // Segment: [genCol=0, sourceIndex=0, sourceLine delta, sourceCol=0]
    const delta = owners[i] - prevSourceLine;
    lines.push(encodeVlq(0) + encodeVlq(0) + encodeVlq(delta) + encodeVlq(0));
    prevSourceLine = owners[i];
  }

  return {
    version: 3,
    sources: ["input.kalm"],
    names: [],
    mappings: lines.join(";"),
  };
}

export function sourceMapComment(map) {
  const json = JSON.stringify(map);
  return `//# sourceMappingURL=data:application/json;base64,${Buffer.from(json).toString("base64")}`;
}

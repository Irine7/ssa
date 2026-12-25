import canonicalize from "canonicalize";

export function canonicalJson(payload: object) {
  const json = canonicalize(payload);
  if (json === undefined) throw new Error("INVALID_EVIDENCE_PAYLOAD");
  return json;
}

export function parseEvidenceJson(raw: string, maxDepth = Infinity): unknown {
  const parsed: unknown = JSON.parse(raw);
  // JSON.parse collapses repeated keys. JCS requires unique keys in the input.
  let serializedKeys = 0;
  // Count separators in valid JSON without a regex over multi-megabyte XDR strings.
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === "\\") i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ":") serializedKeys++;
  }
  let parsedKeys = 0;
  const pending = [{ node: parsed, depth: 0 }];
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (node !== null && typeof node === "object") {
      if (depth > maxDepth) throw new Error("JSON_DEPTH_LIMIT");
      if (!Array.isArray(node)) parsedKeys += Object.keys(node).length;
      for (const value of Object.values(node)) {
        if (value !== null && typeof value === "object") pending.push({ node: value, depth: depth + 1 });
      }
    }
  }
  if (parsedKeys !== serializedKeys) throw new Error("DUPLICATE_JSON_KEYS");
  return parsed;
}
